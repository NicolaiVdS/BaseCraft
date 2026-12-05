// mdb-reader 3.2.0's own page reader (lib/node/Database.js), reached through the build alias `mdb-reader-database` (not in its exports map).
declare module 'mdb-reader-database' {
  export class Database {
    constructor(buffer: Buffer, password: string);
    getPage(page: number): Buffer;
  }
}
