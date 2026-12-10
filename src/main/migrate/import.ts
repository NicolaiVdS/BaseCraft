// Import from a server (C7 R17): the read path reversed. Each picked table is bound as `SELECT *` over a one-table catalog, read by
// the connector's plan in pages, and copied as the stored values the connector decoded into a new local table; every table in one
// SQLite transaction (all or nothing), so a failure, a Stop or a lost connection leaves the front-end as it was.
import type { DatabaseSync } from 'node:sqlite';
import { bracket } from '../../shared/expr/lexer';
import type { TableDesign } from '../../shared/field-types';
import type { ImportProgress } from '../../shared/import-text';
import type { LocaleInfo } from '../../shared/locale-format';
import type { ImportedTable, ServerImportResult } from '../../shared/migrate';
import { errorLog, type ImportTexts } from '../import/text-import';
import { bindQuery } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import type { Connection, RemoteTable } from '../connectors/connector';
import { createTable, DesignValidationError, quoteIdent } from '../db/schema';
import { inTransactionAsync } from '../db/tx';
import { cellsDecoded, lostEvents, lostValues } from '../connectors/lost';

const PAGE = 1000;
const CONNECTOR_PROP = /^(pg|ms)[A-Z]/;

/** R17: the server-read design as a local one: connector props (`pg*`, `ms*`) and `external` removed, the key (already marked by
 *  the connector, an identity sole key already AutoNumber) as the primary key, NOT NULL as a primary key is. */
export function localDesign(t: RemoteTable): TableDesign {
  return { name: t.name, fields: t.design.fields.map((x) => {
    const props = Object.fromEntries(Object.entries(x.props).filter(([k]) => k !== 'external' && !CONNECTOR_PROP.test(k))) as typeof x.props;
    return { name: x.name, props: t.key.includes(x.name) ? { ...props, primaryKey: true, required: true } : props };
  }) };
}

/** `tables`: the offered, picked tables (named as they will be locally). A Stop or a lost connection rejects (the caller maps it). */
export async function importTables(d: { front: DatabaseSync; c: Connection; tables: RemoteTable[]; texts: ImportTexts; region: LocaleInfo;
  tick: (p: ImportProgress) => Promise<void> }): Promise<ServerImportResult> {
  const read = d.tables.map((t) => {
    const query = bindQuery(parseSql(`SELECT * FROM ${bracket(t.name)}`), { table: () => t.design, query: () => null, sourceOf: () => 'srv' });
    return { t, plan: d.c.plan({ query, values: {}, filter: [], sort: [], refs: false, tables: () => t, now: new Date() }) };
  });
  try {
    const counts: number[] = [];
    const notes: Pick<ImportedTable, 'changed' | 'errors' | 'errorTable'>[] = []; // values the connector could not carry (a date before the year 100…): Null, counted and listed
    for (const { plan } of read) counts.push(await d.c.count(plan));
    const total = counts.reduce((n, x) => n + x, 0);
    let done = 0;
    await inTransactionAsync(d.front, async () => {
      for (const [i, { t, plan }] of read.entries()) {
        const design = localDesign(t);
        createTable(d.front, design);
        const cols = design.fields.map((x) => quoteIdent(x.name)).join(', ');
        const ins = d.front.prepare(`INSERT INTO ${quoteIdent(t.name)} (${cols}) VALUES (${design.fields.map(() => '?').join(', ')})`);
        let copied = 0;
        const elog = errorLog(d.front, t.name, d.texts, d.region);
        let errors = 0, changed = 0;
        const nullYesNo = new Map<string, number>();
        const say = async (field: string, line: number, message: string) => { await elog.log(field, line, message); errors++; };
        // ponytail: OFFSET pages outside a server snapshot. A row deleted meanwhile ends the pages short: the count check below fails
        // (nothing kept). A row inserted meanwhile shifts them, with an equal count: the last row is missed, and one before the
        // offset is copied twice (a key's local PRIMARY KEY refuses it, a keyless table keeps it: docs/server-migration.md says so).
        // The reads in one REPEATABLE READ transaction if it matters.
        while (copied < counts[i]!) {
          const events = lostValues(), cell0 = cellsDecoded();
          const page = await d.c.rows(plan, copied, PAGE);
          if (!page.rows.length) break;
          // each value the connector took out or rounded: its row, its field and why (rows are decoded whole, one after the other)
          for (const ev of lostEvents(events)) {
            const line = copied + Math.floor((ev.cell - cell0) / design.fields.length) + 1;
            const m = d.texts.messages as Record<string, string>;
            await say(ev.field, line, ev.reason === 'rounded' ? d.texts.log.truncated : `${m[ev.reason] ?? ev.reason} ${d.texts.log.emptied ?? ''}`.trim());
            changed++;
          }
          // a local Yes/No is NOT NULL (as an absent one is filled at insert): a Null of the server's becomes No
          for (const r of page.rows) ins.run(...r.map((v, k) => {
            if (v !== null || design.fields[k]!.props.type !== 'yesNo') return v;
            nullYesNo.set(design.fields[k]!.name, (nullYesNo.get(design.fields[k]!.name) ?? 0) + 1);
            return 0;
          }));
          copied += page.rows.length;
          done += page.rows.length;
          await d.tick({ done, total, label: t.name });
        }
        for (const [field, n] of nullYesNo) { await say(field, 0, (d.texts.log.nullToNo ?? '{{count}}').replace('{{count}}', String(n))); changed += n; } // a Null Yes/No becomes No: said once per field
        notes[i] = { changed, errors, ...(elog.name() ? { errorTable: elog.name()! } : {}) };
        if (copied !== counts[i]) throw new Error(`bc:migrateCount|${t.name}|${counts[i]}|${copied}`);
      }
    });
    return { ok: true, tables: read.map(({ t }, i) => ({ name: t.name, remote: t.remote, rows: counts[i]!, read: counts[i]!, refused: 0, changed: notes[i]!.changed, errors: notes[i]!.errors, ...(notes[i]!.errorTable ? { errorTable: notes[i]!.errorTable } : {}), skipped: t.skipped })) };
  } catch (e) {
    // data a local CHECK, NOT NULL or UNIQUE refuses (SQLITE_CONSTRAINT), or a design the editor refuses: as a table copy says it
    if (e instanceof DesignValidationError || ((e as { errcode?: number }).errcode ?? 0) % 256 === 19) throw new Error('bc:unsupportedTable', { cause: e });
    throw e;
  }
}
