// Cancel of a text import by its job id (the status bar's Cancel): the transaction rolls back, the base is as it was, and progress goes out as the job's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import en from '../../shared/i18n/en.json';
import { createDispatcher, openSession } from './host';
import type { HostEvent, HostReply } from './protocol';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcic-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

it('a cancelled import leaves no table and no row; its progress is the job\'s', async () => {
  const csv = path.join(dir, 'big.csv');
  fs.writeFileSync(csv, 'A;B\n' + Array.from({ length: 20000 }, (_, i) => `${i};x${i}`).join('\n') + '\n');
  const out: (HostReply | HostEvent)[] = [];
  const d = createDispatcher(() => openSession({ path: path.join(dir, 't.basecraft'), create: true, appVersion: '0.0.0', region: 'fr-FR', sessionId: 's1',
    shared: { openMode: 'exclusive', updateRetries: 1, updateRetryMs: 1 } }, (e) => out.push(e)), (m) => out.push(m));
  await d({ id: 0, method: 'open', args: [{}] });
  const texts = { fieldPrefix: 'Champ', idName: 'N°', errorSuffix: '_Err', errorFields: { error: 'E', field: 'C', line: 'L' }, messages: en.fieldError, log: en.importText.log };
  const pv = await d({ id: 1, method: 'importPreview', args: [csv, null, 'Champ'] }).then(() => out.find((m) => 'id' in m && m.id === 1) as { value: { spec: unknown } });
  const plan = { spec: pv.value.spec, target: { kind: 'new', table: 'T', primaryKey: { kind: 'auto' } } };
  // the interrupt skips the queue: sent before the import starts, it is kept for the job and the import stops at its first tick
  await d({ id: 2, method: 'interrupt', args: ['x1'] });
  await d({ id: 3, method: 'importRun', args: [csv, plan, texts, 'x1'] });
  const r = out.find((m) => 'id' in m && m.id === 3) as { ok: boolean; error?: { message?: string } | string };
  expect(r.ok).toBe(false);
  expect(JSON.stringify(r)).toContain('bc:exportCancelled');
  await d({ id: 4, method: 'listTables', args: [] });
  expect((out.find((m) => 'id' in m && m.id === 4) as { value: unknown[] }).value).toEqual([]);
  // the same import with a job id and no Cancel: progress events carry the job
  await d({ id: 5, method: 'importRun', args: [csv, plan, texts, 'x2'] });
  expect(out.some((m) => 'event' in m && m.event === 'exportProgress' && m.job === 'x2')).toBe(true);
  expect(out.some((m) => 'event' in m && m.event === 'importProgress')).toBe(false);
  await d({ id: 6, method: 'close', args: [] });
});
