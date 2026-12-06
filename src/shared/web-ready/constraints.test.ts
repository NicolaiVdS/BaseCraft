import { describe, expect, it } from 'vitest';
import { generateConstraints, type ConstraintTable, type SqlDialect } from './constraints';
import { f, t } from '../test-fixtures';

const villes: ConstraintTable = { name: 'Villes', schema: 'sales', design: t('Villes', [f('code', 'shortText', { size: 5, primaryKey: true, required: true }), f('nom', 'shortText', { size: 50 })]) };
const clients: ConstraintTable = { name: 'Clients', schema: 'sales', remote: 'clients', design: {
  ...t('Clients', [
    f('id', 'autoNumber', { primaryKey: true }),
    f('Nom', 'shortText', { size: 50, required: true, allowZeroLength: false, indexed: 'yesNoDuplicates' }),
    f('Age', 'number', { numberSize: 'byte', validationRule: 'Between 18 And 99', validationText: 'Adults only' }),
    f('Email', 'shortText', { size: 80, indexed: 'yesNoDuplicates', validationRule: 'Like "*@*.*"' }),
    f('Ville', 'shortText', { size: 5, lookup: { kind: 'table', table: 'Villes', limitToList: true } }),
    f('Statut', 'shortText', { size: 10, defaultValue: '"new"', lookup: { kind: 'values', values: ['new', 'active', 'closed'], limitToList: true } }),
    f('Cree', 'dateTime', { defaultValue: 'Date()' }),
    f('Solde', 'currency', { validationRule: '>=0' }),
    f('Reduc', 'number', { numberSize: 'double', validationRule: 'Python_rule([Reduc])' }),
    f('Actif', 'yesNo', { defaultValue: 'True', validationRule: 'True Or False' }),
    f('Owner', 'shortText', { size: 40 }),
  ]),
  validationRule: '[Solde] >= 0 Or [Statut] = "closed"', validationText: 'A client owing money must be closed',
  indexes: [{ name: 'NomVille', unique: true, fields: [{ name: 'Nom', desc: false }, { name: 'Ville', desc: false }] }],
} };
const run = (dialect: SqlDialect) => generateConstraints({ dialect, tables: [clients], all: [clients, villes], grants: [{ table: 'Clients', select: ['*'], insert: ['sales'], update: ['sales', 'boss'], delete: ['boss'] }] });

describe('generateConstraints', () => {
  it('PostgreSQL: NOT NULL, CHECK, UNIQUE, FK, DEFAULT, list CHECK, table rule, templates', () => {
    const r = run('postgres');
    expect(r.sql).toMatchSnapshot();
    expect(r.sql).toContain('ALTER TABLE "sales"."clients" ALTER COLUMN "Nom" SET NOT NULL;');
    expect(r.sql).toContain('CHECK (("Age" BETWEEN 18 AND 99)); -- Adults only');
    expect(r.sql).toContain(`CHECK (("Email" ILIKE '%@%.%' ESCAPE '\\'))`);
    expect(r.sql).toContain('FOREIGN KEY ("Ville") REFERENCES "sales"."Villes" ("code")');
    expect(r.sql).toContain(`CHECK (lower("Statut") IN (lower('new'), lower('active'), lower('closed')))`);
    expect(r.sql).toContain(`ALTER COLUMN "Cree" SET DEFAULT current_date;`);
    expect(r.sql).toContain(`CHECK ((("Solde" >= 0) OR (lower("Statut") = lower('closed'))));`);
    expect(r.sql).toContain('UNIQUE ("Nom", "Ville")');
  });
  it('SQL Server: ALTER COLUMN with the type, WITH CHECK, DEFAULT constraint, filtered unique index, security policy template', () => {
    const r = run('sqlserver');
    expect(r.sql).toMatchSnapshot();
    expect(r.sql).toContain('ALTER TABLE [sales].[clients] ALTER COLUMN [Nom] nvarchar(50) NOT NULL;');
    expect(r.sql).toContain('WITH CHECK ADD CONSTRAINT');
    expect(r.sql).toContain('CREATE UNIQUE INDEX');
    expect(r.sql).toContain('WHERE [Email] IS NOT NULL');
    expect(r.sql).toContain('DEFAULT (CAST(SYSDATETIME() AS date)) FOR [Cree];');
    expect(r.sql).toContain('DEFAULT (1) FOR [Actif];');
    expect(r.sql).toContain('CREATE SECURITY POLICY');
  });
  it('lists what it cannot translate, with the reason, and never guesses', () => {
    const r = run('postgres');
    expect(r.untranslated.map((u) => `${u.field ?? ''}:${u.what}`)).toEqual(['Reduc:validationRule']);
    expect(r.untranslated[0]!.reason).toMatch(/Python|parse/);
    expect(r.sql).toContain('-- Not translated');
    const noParent = generateConstraints({ dialect: 'postgres', tables: [clients] });
    expect(noParent.untranslated.map((u) => u.what)).toContain('lookup');
  });
  it('a field list, a query Row Source, a member reference and a # wildcard are listed', () => {
    const odd: ConstraintTable = { name: 'T', design: t('T', [
      f('a', 'shortText', { validationRule: 'Like "A#"' }), f('b', 'shortText', { lookup: { kind: 'table', table: 'QVilles', limitToList: true } }),
      f('c', 'number', { validationRule: '>[Forms]![F]![x]' }), f('d', 'number', { validationRule: 'DLookup("x","T")>1' }),
    ]) };
    const r = generateConstraints({ dialect: 'sqlserver', tables: [odd] });
    expect(r.untranslated.map((u) => `${u.field}:${u.what}`)).toEqual(['a:validationRule', 'b:lookup', 'c:validationRule', 'd:validationRule']);
    expect(r.statements).toBe(0);
  });
  it('constraint names stay unique and within the dialect limit', () => {
    const long = 'x'.repeat(70);
    const r = generateConstraints({ dialect: 'postgres', tables: [{ name: long, design: t(long, [f('a', 'number', { validationRule: '>0' }), f('a2', 'number', { validationRule: '>1' })]) }] });
    const names = [...r.sql.matchAll(/ADD CONSTRAINT "([^"]+)"/g)].map((m) => m[1]!);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.length <= 63)).toBe(true);
  });
});
