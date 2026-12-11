# ODBC sources

External Data › ODBC Database reads any database that has an ODBC driver (DuckDB, SQLite, MySQL, Oracle, …). BaseCraft needs no native module: on Windows it drives System.Data.Odbc through PowerShell, on Linux and macOS it runs unixODBC's `isql` (install unixODBC, its `odbcinst` tool and the driver first; on Debian: `sudo apt install unixodbc odbcinst`).

## Import and link

- **Import** copies the chosen tables into new local tables.
- **Link** makes read-only linked tables. The rows are read once into memory when the source is opened; Refresh Link reads them again. A linked ODBC table cannot be edited. The connection string is stored in the database **without its password**.

### What an import or a link keeps

No value is lost without being said. When an import ends, the window gives, for each table, the rows read, written and refused, the values left empty or cut, and the name of the errors table (`<table>_ImportErrors`) that lists them. A link says the values it left empty when it reads the table.

- A value the field cannot hold (a date before the year 100, a number beyond the type) is left empty and listed; the row stays, as in Access.
- The type is chosen so that the values fit: an integer beyond 32 bits is a Double, a BIGINT or any number of 16 digits and more is kept whole as text, a text longer than the size the source declares widens its field (Long Text above 255 characters), a number written with an exponent is read as its digits.
- A DECIMAL or NUMERIC is read as text from the driver: up to 15 significant digits it is a Double, beyond that the field is Text and every digit is kept. Texts keep their edge spaces. A PostgreSQL timestamp with time zone is shown at the workstation's hour (the session is set to the workstation's zone), the same hour as the native PostgreSQL link and as Access.
- Several links of one source share it: linking more tables later leaves the earlier ones readable.

The dialog takes a DSN of this computer or a connection string, plus a user name and a password. A source that takes no login (a DuckDB or SQLite DSN) needs neither: leave both empty.

### Known sources and remembered logins

- The dialog's **Known source** list offers the ODBC sources the database already links. Choosing one fills the connection string and the user; leave the password empty to use the login this session already holds for it.
- A login is tied to the **connection string and the user** (not to the linked source's id): a copy of the database whose string was changed gets no saved login. Links and pass-throughs with the same string and user share one login. In a file you have **not** trusted, a remembered login is never used unasked: the prompt appears (a login typed in this session is used).
- **Remember the password on this workstation** keeps the login in the operating system's keyring (the same store as the PostgreSQL and SQL Server logins, only where the keyring encrypts it: never a weak fallback). Without it, or without a keyring, the login is asked once per session. The password is never written to the database.
- The PostgreSQL and SQL Server link dialogs likewise offer a **Known server** list (the servers the database already links). Choosing one fills the fields; leave the password empty to use the known one.

### A source without a login

A source linked with an empty user and password never shows the login prompt in a file you trust (content enabled with **Enable Content**, or a trusted folder): after a restart the link reads its tables as if the empty login had been typed. If that read fails (for instance the source now requires a password), the normal login prompt appears, and it accepts an empty user and password too.

In a file you have **not** trusted, the prompt still appears (one click on OK with the fields empty), so that a received file's connection string is never used without your consent.

## Pass-through queries on an ODBC source

Create › Query Design, Query Type › Pass-Through, then Property Sheet › **Connection**: the list holds the ODBC sources of the database's links, and *Other ODBC source…* opens the same DSN / connection string form. The query keeps the connection string without its password, and its label. The text is sent to the source exactly as typed, in the source's own SQL dialect. The properties behave as described for [PostgreSQL's pass-through queries](postgresql.md#pass-through-queries): **Returns Records**, **ODBC Timeout**, a read-only snapshot held in memory, never the source of another query.

- The login is the source's: links and pass-throughs to the same connection string share one prompt (and one remembered login). A source with no login asks nothing.
- **Returns Records = Yes** shows the result as a read-only snapshot. Column types are mapped as the ODBC import maps them (integers, numbers, Yes/No, dates, text; a type BaseCraft cannot hold is Null).
- **Returns Records = No** runs the statement, with no question, and reports nothing but success (the affected count is not shown).
- **ODBC Timeout**: after that many seconds the runner is stopped (its process is killed) and the timeout is reported; 0 means no limit. **Stop** kills the runner the same way. The driver's own command timeout is switched off (the process kill is the limit). A killed driver may leave a statement running on a server that does not notice the dropped client.
- **Trusted files only.** An ODBC pass-through, with Returns Records set to Yes or No, runs only in a file you trust: content enabled with **Enable Content**, or in a trusted folder. Otherwise it is blocked with the same message as an action query in disabled mode. (A source with no login would otherwise let a received file run its own SQL on your data source at once, and some drivers, DuckDB for one, can read and write local files.) Server pass-throughs keep their own rules, described in the PostgreSQL page.
- Older BaseCraft versions cannot read this kind of query: they report an invalid query rather than guess.

## Limits

- Windows (PowerShell): the text runs as one command; the first result set is shown, and the affected count is the sum over the results.
- Linux and macOS (`isql`): **the connection string, password included, is an argument of the `isql` process, visible (`ps`) to other processes while it runs**; `isql` offers no way to read it from stdin, and BaseCraft does not yet write a private temporary `odbc.ini` instead. Use a trusted machine, or a source with no password (a DSN holding its own secret in `odbc.ini`). Values are read from isql's HTML table (`-w`): a line break or any other byte inside a value is kept, NULL and an empty text stay apart, and a value whose bytes are not UTF-8 is read as Windows-1252 (one character per byte, as Access gets it through an ANSI driver). isql itself cuts a value longer than 300 characters (it keeps 300 and adds `...`) and ends a value at a NUL byte. Error texts never show the password or the user name; a result whose values pass 200 million bytes is refused ("result too large", with the table's name). A pass-through's text is sent one line at a time, so its line breaks become spaces (a `--` comment or a string holding a line break changes meaning); every column comes back as text; the affected count is not reported. This path was tried on Debian 13 (unixODBC 2.3.12) with the DuckDB ODBC driver 2.0.1, and on Arch Linux (unixODBC 2.3.14) with the Pervasive PSQL v11 client: DSN list, linked tables without a login, window functions, multi-line text, action statements, SQL errors, timeout and Stop.
- A linked table is read whole into memory; a pass-through result too: filter in the SQL text.
- ODBC links are read-only (writes would need a SQL dialect connector per driver family).
