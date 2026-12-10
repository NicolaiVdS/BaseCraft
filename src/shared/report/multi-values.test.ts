// A report prints a multivalued control as « b; d »: its text is a column of the data (renderer/report/load.ts), the control reads it.
import { describe, expect, it } from 'vitest';
import type { DesignDoc } from '../design/model';
import { defaultProps } from '../field-types';
import { multiField } from '../multi-values';
import { layoutReport } from './layout';
import { readReport } from './model';
import type { LayoutEnv } from './types';

const env: LayoutEnv = { locale: 'fr-FR', lang: 'fr', now: () => new Date(Date.UTC(2026, 9, 22)), errorText: { error: '#Erreur', name: '#Nom?' } };
const MV = { table: 'T_V', keys: [{ parent: 'Id', child: 'Id' }], value: 'V' };
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 8000 },
  sections: [{ kind: 'detail', height: 400, props: {}, controls: [{ kind: 'comboBox', name: 'V', left: 0, top: 0, width: 3000, height: 300, props: { MultiValues: MV } }] }],
};

describe('report, multivalued control', () => {
  it('prints the text the loader put in its column; a record with none prints nothing; no issue is raised for the column the source does not have', async () => {
    const fields = [{ name: 'Id', type: 'number' as const, props: defaultProps('number') }, { name: multiField('V'), type: 'shortText' as const, props: defaultProps('shortText') }];
    const data = { fields, rows: [[1, 'b; d'], [2, '']] };
    const r = await layoutReport(readReport(doc, fields), data, env);
    expect(r.issues).toEqual([]);
    const texts = r.pages[0]!.bands.filter((b) => b.section === 'detail').map((b) => b.items.map((i) => (i.kind === 'text' ? i.lines.map((l) => l.text).join('') : null)));
    expect(texts).toEqual([['b; d'], ['']]);
    expect(readReport(doc, [{ name: 'Id', type: 'number', props: defaultProps('number') }]).issues).toEqual([]);   // the designer's own description of the source
  });
});
