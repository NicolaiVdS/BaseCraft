// The Access test export (tests/fixtures/access/Ventes-complet.export), converted by the import's own code: every module is valid Python
// (`ast.parse`), imports without a NameError (the basecraft package installed, the bridge mocked), and the converted code gives VBA's answers.
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { convertAccessDesign } from '../shared/access-design'
import { registerFunctions, SYSTEM_DDL } from '../main/db/file-format'
import { readAccessExport, readExportDesigns, readExportModules } from '../main/import/access-export'
import { buildVbaEnv, codeKey, moduleDef } from '../main/import/access-modules'
import { installBasecraftLib } from '../renderer/python/install-lib'

const FIXTURE = join(__dirname, '../../tests/fixtures/access/Ventes-complet.export')
const dir = join(__dirname, 'basecraft')
const files = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.py')).map((f) => [f, readFileSync(join(dir, f), 'utf8')]))

/** The fixture as the import saves it: Python module name -> source. */
function converted(): Map<string, string> {
  const db = new DatabaseSync(':memory:')
  registerFunctions(db)
  for (const ddl of SYSTEM_DDL) db.exec(ddl)
  const r = readAccessExport(FIXTURE, 'Ventes-complet.accdb')
  if (!r.ok) throw new Error('fixture')
  const modules = readExportModules(FIXTURE, r.export)
  const designs = readExportDesigns(FIXTURE, r.export)
  const tables = r.export.tables.map((t) => ({ remote: t.name, name: t.name, fields: t.fields.map((f) => f.name) }))
  const env = buildVbaEnv(db, { modules, designs, tables, queries: [{ remote: 'QTotaux', name: 'QTotaux' }] })
  const out = new Map<string, string>()
  for (const m of modules) {
    const e = env.modules.get(m.name)!
    out.set(e.python, moduleDef(m.text!, { kind: e.kind, name: m.name, python: e.python, env }).def.source)
  }
  for (const d of designs) {
    const code = convertAccessDesign(d.text!, d.kind).code
    const key = codeKey(d.kind, d.name)
    if (code === null) continue
    const e = env.modules.get(key)!
    out.set(e.python, moduleDef(code, { kind: d.kind, name: key, python: e.python, env: { ...env, form: env.forms.get(key) } }).def.source)
  }
  return out
}

let py: PyodideInterface
const mods = converted()

beforeAll(async () => {
  py = await loadPyodide()
  py.registerJsModule('_bc_bridge', { call: () => null })
  installBasecraftLib(py, files)
  py.FS.mkdirTree('/home/pyodide/bcmods')
  for (const [name, src] of mods) py.FS.writeFile(`/home/pyodide/bcmods/${name}.py`, src)
  py.runPython('import sys\nsys.path.insert(0, "/home/pyodide/bcmods")')
}, 60_000)

describe('the converted fixture', () => {
  it('holds a standard module, a class, and the code of a form', () => {
    expect([...mods.keys()].sort()).toEqual(['Form_FClients', 'ModOutils', 'ModVentes', 'Panier'])
  })

  it('every module passes ast.parse', () => {
    py.globals.set('sources', py.toPy(Object.fromEntries(mods)))
    expect(py.runPython('import ast\nlen([ast.parse(s) for s in sources.values()])')).toBe(mods.size)
  })

  it('every module imports without an error', () => {
    for (const name of mods.keys()) expect(() => py.runPython(`import importlib\nimportlib.import_module("${name}")`), name).not.toThrow()
  })

  it('the converted code answers as VBA does', () => {
    expect(py.runPython('import ModVentes\nModVentes.TotalTTC(100)')).toBe(120)
    expect(py.runPython('ModVentes.Categorie(500)')).toBe('Moyen')
    expect(py.runPython('ModVentes.Categorie(5000) + ModVentes.Categorie(5)')).toBe('GrosPetit')
    expect(py.runPython('import ModOutils\nModOutils.CalculDouble(21)')).toBe(42)
    expect(py.runPython('import Panier\np = Panier.Panier()\np.Ajouter(5)\np.Ajouter(7)\n[p.Nombre, p.Total()]').toJs()).toEqual([2, 12])
    expect(py.runPython('ModVentes.Diviser(1, 0)')).toBe(0) // On Error Resume Next, then Err.Number <> 0
  })
})
