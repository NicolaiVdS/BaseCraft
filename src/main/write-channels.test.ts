import { describe, expect, it, vi } from 'vitest';
import { CH } from '../shared/api';
import { WRITE_CHANNELS } from './write-channels';

/** What ipc.ts does after a handler succeeded. */
const after = (ch: string, notify: () => void) => { if (WRITE_CHANNELS.has(ch)) notify(); };

describe('the channels that tell the browsers the data changed', () => {
  it('a write does, a read does not', () => {
    const n = vi.fn();
    for (const ch of [CH.rowsInsert, CH.queriesRunAction, CH.tablesSave, CH.objectsSave, CH.linksRefresh]) after(ch, n);
    expect(n).toHaveBeenCalledTimes(5);
    n.mockClear();
    for (const ch of [CH.importPick, CH.importPreview, CH.linksInspect, CH.linksList, CH.odbcDsns, CH.webAppGet, CH.resourcesPickFile, CH.rowsPage, CH.rowsCount, CH.objectsGet, CH.accessImportInspect]) after(ch, n);
    expect(n).not.toHaveBeenCalled();
  });
  it('names real channels only', () => { for (const ch of WRITE_CHANNELS) expect(Object.values(CH)).toContain(ch); });
});
