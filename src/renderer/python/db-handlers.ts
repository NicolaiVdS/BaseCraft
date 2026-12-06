// Python's `db` (D2 R8): recordsets and action queries through the existing data API.
import type { QueryRef, RowRef, RowWriteResult } from '../../shared/api'
import type { CellInput, SqlValue } from '../../shared/coerce'
import { sameName, type FieldDef } from '../../shared/field-types'
import { localeInfo } from '../../shared/locale-format'
import { toSourceRef, type RecordSourceRef, type SourceInfo, type SourcePageRequest } from '../../shared/record-source'
import { isSelectBody } from '../../shared/query/ast'
import { isActionDefinition } from '../../shared/query/definition'
import { parseSql } from '../../shared/query/sql-parser'
import { sqlToWire, wireToCell } from '../../shared/python/values'
import { api } from '../bridge'
import { rowTest } from '../form/search-record'
import { memberValue } from '../form/form-instances'
import { fieldErrorParams } from '../datasheet/record-messages'
import { i18n } from '../i18n'
import { refusalMessage } from '../query/run-action'
import { callUserFunction } from './expr-call'
import { handled } from './handler-error'
import { formOf } from './object-handlers'
import type { BridgeHandler } from './python-host'

const MAX_HANDLES = 64
const PAGE = 1000
/** `extra`: what a form's records read with besides the source (sort, filters, Where Condition), for a recordset taken from a form. */
type Source = { ref: RecordSourceRef; info: SourceInfo; params?: Record<string, CellInput>; extra?: Pick<SourcePageRequest, 'sort' | 'filter' | 'where'>;
  local?: { rows: SqlValue[][]; rowids: RowRef[] } /* a Data Entry form's records: only the ones added since */ }
type Errors = Extract<RowWriteResult, { errors: unknown }>['errors']

const bad = (what: string): never => { throw new Error(`bc:badArgument|${what}`) }
const cells = (o: unknown): Record<string, CellInput> =>
  Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>).map(([k, v]) => [k, wireToCell(v)]))

/** A refused write rejects with what the datasheet shows for its first error (dialog.error.saveRefused: “field”: message). */
function refused(errors: Errors, info?: SourceInfo): never {
  const e = errors[0]
  const fd = info?.fields.find((f) => f.name === e.field)
  const p = fieldErrorParams(e, fd as FieldDef | undefined, { lang: i18n.language.startsWith('fr') ? 'fr' : 'en', region: localeInfo('en-US') }, i18n.t.bind(i18n))
  throw new Error(`bc:saveRefused|${p.context === 'record' ? 'record' : p.field}|${p.message}`)
}
const conflict = (): never => { throw new Error(`bc:saveRefused|record|${i18n.t('macro.error.saveRefused')}`) }

export function dbHandlers(): Record<string, BridgeHandler> {
  const sources = new Map<number, Source>()   // insertion order: the oldest goes first
  let next = 1
  const source = (h: unknown): Source => sources.get(h as number) ?? bad('handle')
  /** The Attachment column `name` of a source and where its files live: the table's own field, or an updatable query's key-table column. */
  const attachmentOf = (h: unknown, name: unknown): { table: string; field: string } => {
    const { ref, info } = source(h)
    const f = info.fields.find((x) => x.type === 'attachment' && sameName(x.name, String(name))) ?? bad('field')
    if (ref.kind === 'table') return { table: ref.name, field: f.name }
    return info.updatable && f.origin && info.keyTable !== undefined && sameName(f.origin.table, info.keyTable) ? f.origin : bad('attachment')
  }
  /** A page of a source: from memory for a Data Entry form's recordset, else read. */
  const pageOf = async (s: Pick<Source, 'ref' | 'params' | 'extra' | 'local'>, offset: number, limit: number, fresh = false) => s.local
    ? { rows: s.local.rows.slice(offset, offset + limit), rowids: s.local.rowids.slice(offset, offset + limit), total: s.local.rows.length }
    : api.sources.page(s.ref, { offset, limit, ...(s.params && { params: s.params }), ...s.extra, ...(fresh && { fresh: true }) })
  const openSource = async (ref: RecordSourceRef, p: Record<string, CellInput> | undefined, extra?: Source['extra'], local?: Source['local']) => {
    const info = await api.sources.describe(ref, p)
    const page = await pageOf({ ref, params: p, extra, local }, 0, 1, true)
    if (sources.size >= MAX_HANDLES) sources.delete(sources.keys().next().value!)
    const handle = next++
    sources.set(handle, { ref, info, params: p, ...(extra && { extra }), ...(local && { local }) })
    return { handle, fields: info.fields.map((f) => ({ name: f.name, type: f.type })), updatable: info.updatable, total: page.total }
  }
  const writable = (s: Source): Source => (s.info.updatable ? s : (() => { throw new Error('bc:notUpdatable') })())

  const handlers: Record<string, BridgeHandler> = {
    'db.open': async ([src, params]) => {
      const [tables, queries] = await Promise.all([api.tables.list(), api.objects.list('query')])
      const ref = toSourceRef(String(src), tables.map((t) => t.name), queries.map((q) => q.name))
      if (!ref) throw new Error(`bc:notFound|unknownSource|${src}`)
      return openSource(ref, params ? cells(params) : undefined)
    },
    // the form's records as a recordset: its source with the sort, filters, Where Condition and parameters in force (a snapshot: moving it does not move the form)
    'form.recordset': async ([f]) => {
      const q = (await formOf(f)).recordsRequest()
      if (!q) throw new Error('bc:notFound|unknownSource|')
      return openSource(q.ref, q.params, { ...(q.sort.length && { sort: q.sort }), ...(q.filter.length && { filter: q.filter }), ...(q.where !== undefined && { where: q.where }) }, q.local)
    },
    // the position of the first row passing the DAO criteria (or whose key is the bookmark), read from the start; null: none
    'db.find': async ([h, criteria, mark]) => {
      const s = source(h)
      let test: ((row: never) => Promise<boolean>) | null = null
      if (criteria != null) {
        const st = await api.app.getSettings()
        test = rowTest(String(criteria), s.info.fields, { locale: st.region, lang: i18n.language.startsWith('fr') ? 'fr' : 'en', now: () => new Date(), member: memberValue, callUser: callUserFunction })
      }
      for (let offset = 0; ; offset += PAGE) {
        const page = await pageOf(s, offset, PAGE)
        for (let i = 0; i < page.rows.length; i++) {
          if (mark != null ? page.rowids[i] === mark || String(page.rowids[i]) === String(mark) : await test!(page.rows[i] as never)) return offset + i
        }
        if (page.rows.length < PAGE) return null
      }
    },
    'db.close': async ([h]) => { sources.delete(h as number); return null },
    'db.page': async ([h, offset, limit]) => {
      const s = source(h)
      const page = await pageOf(s, Number(offset), Number(limit))
      return { rows: page.rows.map((r) => r.map((v, i) => sqlToWire(v, s.info.fields[i]?.type))), rowids: page.rowids, total: page.total }
    },
    'db.attachments': async ([h, rowid, field]) => { const a = attachmentOf(h, field); return api.attachments.list(a.table, a.field, rowid as never) },
    'db.attachmentData': async ([h, rowid, field, id]) => {
      const a = attachmentOf(h, field)
      const { data } = await api.attachments.read(a.table, a.field, rowid as never, Number(id))
      let bin = ''
      for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000))
      return btoa(bin)
    },
    'db.attachmentSave': async ([h, rowid, field, id, path]) => {
      const a = attachmentOf(h, field)
      await api.attachments.saveTo(a.table, a.field, rowid as never, Number(id), String(path))
      return null
    },
    'db.save': async ([h, rowid, values]) => {
      const s = writable(source(h)), v = cells(values)
      if (s.ref.kind === 'table') {
        const r = rowid === null ? await api.rows.insert(s.ref.name, v) : await api.rows.update(s.ref.name, rowid as number, v)
        if (r.ok) return { rowid: r.rowid }
        return 'errors' in r ? refused(r.errors, s.info) : conflict()
      }
      const r = await api.sources.save(s.ref as QueryRef, { rowid: rowid as never, values: v })
      if (r.ok) return { rowid: r.rowid }
      return 'errors' in r ? refused(r.errors, s.info) : conflict()
    },
    'db.delete': async ([h, rowid]) => {
      const s = writable(source(h))
      const table = s.ref.kind === 'table' ? s.ref.name : s.info.keyTable ?? bad('keyTable')
      const r = await api.rows.delete(table, [rowid as never])
      if (!r.ok) refused([{ field: '', code: 'related', table: r.table }], s.info)
      return null
    },
    // SQL text, or (G6) the name of a saved action query: the form the web allows, since it refuses SQL text. Parameters by name, as for a recordset.
    'db.execute': async ([sql, params]) => {
      const text = String(sql)
      let ref: QueryRef
      if (/^\s*(insert|update|delete|select|transform|parameters)\b/i.test(text)) {
        let q; try { q = parseSql(text) } catch { q = null }
        if (!q || isSelectBody(q)) throw new Error('bc:runSqlSelect')
        ref = { kind: 'sql', sql: text }
      } else {
        const found = (await api.objects.list('query')).find((x) => sameName(x.name, text.trim()))
        if (!found) throw new Error(`bc:notFound|unknownSource|${text}`)
        if (!isActionDefinition((await api.objects.get('query', found.name)).definition)) throw new Error('bc:runSqlSelect')
        ref = { kind: 'query', name: found.name }
      }
      const r = await api.queries.runAction(ref, cells(params), { skipFailures: false, replaceTable: false })
      if (r.ok) return r.count
      if (r.reason === 'rowErrors') refused(r.errors)
      const m = refusalMessage(r)
      throw Object.assign(new Error(i18n.t(m.key, m.params)), { code: r.reason, ready: true }) // the text the query dialog shows
    },
  }
  return Object.fromEntries(Object.entries(handlers).map(([k, f]) => [k, handled(f)]))
}
