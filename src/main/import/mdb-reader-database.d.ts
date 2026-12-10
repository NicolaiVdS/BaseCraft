// mdb-reader 3.2.0's own page reader (lib/node/Database.js), reached through the build alias `mdb-reader-database` (not in its exports map).
declare module 'mdb-reader-database' {
  export class Database {
    constructor(buffer: Buffer, password: string);
    readonly format: unknown;
    getPage(page: number): Buffer;
    findPageRow(pageRow: number): Buffer;
  }
}
// Its other modules, through the alias `mdb-reader-lib` (its lib/node folder).
declare module 'mdb-reader-lib/Table.js' {
  export const Table: new (name: string, database: { format: unknown; getPage(page: number): Buffer; findPageRow(pageRow: number): Buffer }, firstDefinitionPage: number) => import('mdb-reader').Table;
}
declare module 'mdb-reader-lib/data/index.js' {
  export function readFieldValue(buffer: Buffer, column: { type: import('mdb-reader').Column['type'] }, database: { format: unknown }): unknown;
}
declare module 'mdb-reader-lib/usage-map.js' {
  export function findMapPages(buffer: Buffer, database: object): number[];
}
