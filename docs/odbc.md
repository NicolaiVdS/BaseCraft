# ODBC sources

External Data › ODBC Database reads any database that has an ODBC driver (Pervasive PSQL / Actian Zen, DuckDB, SQLite, MySQL, Oracle, …). It needs the ODBC driver manager and the source's driver on this computer: Windows has its driver manager built in; on Linux and macOS install unixODBC first (on Debian: `sudo apt install unixodbc odbcinst`), then the driver.

- **Linked tables** are read and written live through `bc-odbc`, a small helper program that ships with BaseCraft (see [The ODBC helper](#the-odbc-helper)).
- **Import** and **pass-through queries** run the source's statements through System.Data.Odbc in PowerShell on Windows, and through unixODBC's `isql` on Linux and macOS.

## Import and link

- **Import** copies the chosen tables into new local tables.
- **Link** makes linked tables that stay on the source, as Access links ODBC tables. The connection string is stored in the database **without its password**. Tables linked from one source share its connection and login, and linking more tables later leaves the earlier ones readable.
- **Allow changes to the linked tables** (Link only, off by default) lets the tables linked take new records, changes and deletions. Without it they are read-only. To change it later, open the Linked Table Manager, tick the tables and use **Allow Changes** or **Make Read-Only**; its Source column says *changes allowed* for the tables that take them. Tables of one connection can be linked both ways: each choice is a source of its own.

### How a linked table is read

- A datasheet, form or report reads its rows page by page. A page that follows the last one reads on, and any other page runs the statement again from the start (ODBC has no OFFSET).
- Criteria, sorts, joins and totals over the source's tables alone are sent to the source in ODBC's portable SQL (SQL-92 and the `{fn …}` escapes), but only with the functions its driver lists. What the driver cannot do is computed by BaseCraft on the rows the source sends, so a text sort on a driver without `UCASE` still sorts as Access does.
- A query that mixes a linked ODBC table with a local table, or with a table of another source, first reads the rows it needs into a temporary table, as for PostgreSQL and SQL Server (see [Linked files](linked-files.md)). A table that would bring more than 500,000 rows is refused with its size: add a criterion on a number or a date of that table.
- **Stop** ends the statement running: the helper is stopped (the source rolls back what it had open) and the next read opens a new connection.
- A Pervasive source is recognized by its product name. Its texts are Windows-1252, its SQL has `SELECT TOP n`, and its integer division and `DateDiff` follow Access's rules. Any other source is *generic*: its texts are UTF-8, and only what its driver reports is used.
- A text is decoded as UTF-8 when its bytes are UTF-8, else as Windows-1252, as Access gets it through an ANSI driver. A fixed-width `CHAR` column keeps its trailing spaces, as Access shows them.

### Changes to a linked table

A table takes changes when its source allows them (above) and it has a key:

- **The key** is the table's primary key, or else its narrowest unique index. A table without either is read-only, as in Access when a linked table has no unique index.
- **A key the source numbers itself** (Pervasive `IDENTITY`/`AUTOINC`, SQL Server `identity`, Access `COUNTER`) is an AutoNumber field when it is the table's whole key. The new record is read back by the key the source gave it: `@@IDENTITY` on Pervasive, SQL Server and Access, `last_insert_rowid()` on SQLite, `LAST_INSERT_ID()` on MySQL and MariaDB, `lastval()` on PostgreSQL. On another product the new record shows as typed until the next requery. A numbered column that is not the key stays a Number field and is never required: the source fills it.
- **Another user's change.** Before a record is saved, it is locked on the source, read again and compared with the values the datasheet read, in BaseCraft's own stored form. Long Text, Hyperlink, Single and Double fields are not compared. A record changed meanwhile opens the conflict window with its current values; a record deleted meanwhile is reported as deleted. A deletion is made by key, unchecked, as in Access.
- **Locks.** The lock is a no-op update of the record's key inside a transaction, which works on any SQL source. Another program that writes the same record meanwhile waits for it. Pervasive makes it wait about eight seconds, then refuses with *The record or page is locked (Btrieve Error 84)*. Records the save does not touch stay free.
- **Refusals** are shown on the field when the source says what was wrong: a duplicate key, an empty required field, a text too long, a date or number the column cannot hold, a missing related record. Pervasive's duplicate-key refusal (Btrieve Error 5) names no column, so the message names one only when a single field was typed. Anything else is shown in the source's own words.
- **Characters.** A text with a character that the source's character set lacks (Windows-1252 on Pervasive: `ł`, `ő`, Chinese…) is refused before anything is sent, naming the character, never stored as `?`. A text longer than the field is refused by the field's size, as in a local table.
- **Action queries, and forms over several tables,** run in one transaction on the source: if one record is refused, everything of that run is undone. Each record they write is locked until the run ends.

### What an import or a link keeps

No value is lost without being said. When an import ends, the window gives, for each table, the rows read, written and refused, the values left empty or cut, and the name of the errors table (`<table>_ImportErrors`) that lists them. A link says the values it left empty when it reads the table.

- A value the field cannot hold (a date before the year 100, a number beyond the type) is left empty and listed; the row stays, as in Access.
- Import chooses each type so that the values fit: an integer beyond 32 bits becomes a Double, a BIGINT or any number of 16 or more digits is kept whole as text, a text longer than the size the source declares widens its field (Long Text above 255 characters), and a number written with an exponent is read as its digits.
- Import reads a DECIMAL or NUMERIC as text from the driver: up to 15 significant digits it is a Double, beyond that the field is Text and every digit is kept. A link keeps a DECIMAL as a Decimal field of its precision and scale (BIGINT as Decimal 19), exact.
- Texts keep their edge spaces. A PostgreSQL timestamp with time zone is shown at the workstation's hour (the session is set to the workstation's zone), the same hour as the native PostgreSQL link and as Access.

The dialog takes a DSN of this computer or a connection string, plus a user name and a password. A source that takes no login (a DuckDB or SQLite DSN) needs neither: leave both empty.

### Known sources and remembered logins

- The dialog's **Known source** list offers the ODBC sources the database already links. Choosing one fills the connection string and the user; leave the password empty to use the login this session already holds for it.
- A login is tied to the **connection string and the user**, not to the linked source's id, so a copy of the database whose string was changed gets no saved login. Links and pass-throughs with the same string and user share one login, whether or not they allow changes. In a file you have **not** trusted, a remembered login is never used unasked: the prompt appears (a login typed in this session is used).
- **Remember the password on this workstation** keeps the login in the operating system's keyring: the same store as the PostgreSQL and SQL Server logins, used only where the keyring encrypts it, never a weak fallback. Without it, or without a keyring, the login is asked once per session. The password is never written to the database.
- The PostgreSQL and SQL Server link dialogs likewise offer a **Known server** list (the servers the database already links). Choosing one fills the fields; leave the password empty to use the known one.

### A source without a login

A source linked with an empty user and password never shows the login prompt in a file you trust (content enabled with **Enable Content**, or a trusted folder): after a restart the link reads its tables as if the empty login had been typed. If that read fails (for instance the source now requires a password), the normal login prompt appears, and it accepts an empty user and password too.

In a file you have **not** trusted, the prompt still appears (one click on OK with the fields empty), so that a received file's connection string is never used without your consent.

## Pass-through queries on an ODBC source

Create › Query Design, Query Type › Pass-Through, then Property Sheet › **Connection**: the list holds the ODBC sources of the database's links, and *Other ODBC source…* opens the same DSN / connection string form. The query keeps the connection string without its password, and its label. The text is sent to the source exactly as typed, in the source's own SQL dialect. The properties behave as described for [PostgreSQL's pass-through queries](postgresql.md#pass-through-queries): **Returns Records**, **ODBC Timeout**, a read-only snapshot held in memory, never the source of another query.

- The login is the source's: links and pass-throughs to the same connection string share one prompt (and one remembered login). A source with no login asks nothing.
- **Returns Records = Yes** shows the result as a read-only snapshot. Column types are mapped as the ODBC import maps them (integers, numbers, Yes/No, dates, text; a type BaseCraft cannot hold is Null).
- **Returns Records = No** runs the statement, with no question, and reports only success (the affected count is not shown).
- **ODBC Timeout**: after that many seconds the runner is stopped (its process is killed) and the timeout is reported; 0 means no limit. **Stop** kills the runner the same way. The driver's own command timeout is switched off (the process kill is the limit). A killed driver may leave a statement running on a server that does not notice the dropped client.
- **Trusted files only.** An ODBC pass-through, with Returns Records set to Yes or No, runs only in a file you trust: content enabled with **Enable Content**, or in a trusted folder. Otherwise it is blocked with the same message as an action query in disabled mode. Without this rule, a received file could run its own SQL on a source with no login at once, and some drivers (DuckDB for one) can read and write local files. Server pass-throughs keep their own rules, described in the PostgreSQL page.
- Older BaseCraft versions cannot read this kind of query: they report an invalid query rather than guess.

## The ODBC helper

`bc-odbc` is a small C program (`native/odbc-helper/bc-odbc.c`) that BaseCraft starts for each connection. It speaks JSON lines with BaseCraft over its standard input and output, and loads the driver manager when it starts: `odbc32.dll` on Windows, unixODBC's `libodbc.so.2` on Linux, unixODBC or iODBC on macOS. It moves texts as bytes, and BaseCraft decodes and encodes them in the source's character set.

- The packaged application holds it under `resources/odbc-helper/` (on macOS, `Contents/Resources/odbc-helper/`).
- In development, `npm run build:odbc-helper` builds it for this computer with its C compiler (`CC`, else `cc`) into `build/odbc-helper/<platform>-<arch>/`; on Linux and macOS it needs unixODBC's headers (`unixodbc-dev` on Debian, `brew install unixodbc` on macOS).
- `npm run build:odbc-helper -- --target <platform>-<arch>` builds a release target with [zig](https://ziglang.org/download/) `cc` on the `PATH` (CI uses 0.17.1): `linux-x64` and `linux-arm64` for glibc 2.28 and later, `darwin-arm64` for macOS 11 and later, `win32-x64`. The `dist:*` scripts and CI build their targets this way, and the packaged smoke test (`npm run smoke:packaged`) checks that the helper is in the package and answers.
- Without the helper or the driver manager, a linked ODBC table says so (*ODBC links are not available on this computer: … was not found*), and the Linked Table Manager shows *ODBC not available on this computer*.

## Limits

- Windows (PowerShell, import and pass-through): the text runs as one command; the first result set is shown, and the affected count is the sum over the results.
- Linux and macOS (`isql`, import and pass-through): **the connection string, password included, is an argument of the `isql` process, visible (`ps`) to other processes while it runs**. `isql` cannot read it from stdin, and BaseCraft does not yet write a private temporary `odbc.ini` instead. Use a trusted machine, or a source with no password (a DSN holding its own secret in `odbc.ini`). Linked tables do not have this problem: the helper gets the connection string on its standard input.
- Values are read from isql's HTML table (`-w`): a line break or any other byte inside a value is kept, NULL and an empty text stay apart, and a value whose bytes are not UTF-8 is read as Windows-1252. isql itself cuts a value longer than 300 characters (it keeps 300 and adds `...`) and ends a value at a NUL byte. Error texts never show the password or the user name. A result whose values pass 200 million bytes is refused ("result too large", with the table's name).
- A pass-through's text is sent one line at a time, so its line breaks become spaces (a `--` comment or a string holding a line break changes meaning). Every column comes back as text, and the affected count is not reported.
- A pass-through result is held in memory: filter in the SQL text.
- A linked table without a primary key or unique index is read-only. Binary columns are left out of a link (listed as skipped).
- Tried with the Pervasive PSQL v11 client on Arch Linux (unixODBC 2.3.14): reads on a production database of 655 tables; writes, locks and refusals on a local Pervasive 11.30 server; SQLite's ODBC driver in CI. Import and pass-throughs were also tried on Debian 13 (unixODBC 2.3.12) with the DuckDB ODBC driver 2.0.1.
