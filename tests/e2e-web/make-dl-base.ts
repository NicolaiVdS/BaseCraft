// A published base with local tables only (no database needed): Docs, one row holding 12 attachments of 300 KB (a page with a dozen pictures), published read-only.
//   node scripts/run-ts.mjs tests/e2e-web/make-dl-base.ts <folder>
import fs from 'node:fs';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from '../../src/main/db/file-format';
import { addAttachments } from '../../src/main/db/attachments';
import { createTable } from '../../src/main/db/schema';
import { saveWebApp } from '../../src/main/db/web-app';
import { emptyWebApp } from '../../src/shared/web-app';
import { f, t } from '../../src/shared/test-fixtures';

export default async function main([folder]: string[]) {
  fs.mkdirSync(folder!, { recursive: true });
  const base = join(folder!, 'dl.basecraftr');
  fs.rmSync(base, { force: true });
  createBaseFile(base, '0.0.0');
  const db = openBaseFile(base, 'write', '0.0.0').db;
  createTable(db, t('Docs', [f('Nom', 'shortText'), f('Pieces', 'attachment')]));
  db.exec("INSERT INTO Docs (Nom) VALUES ('A')");
  addAttachments(db, 'Docs', 'Pieces', 1, Array.from({ length: 12 }, (_, i) => ({ name: `p${i}.bin`, data: Buffer.alloc(300_000, i + 1) })));
  saveWebApp(db, { ...emptyWebApp(), title: 'dl', tables: [{ name: 'Docs', read: ['*'], insert: [], update: [], delete: [] }] });
  db.close();
}
