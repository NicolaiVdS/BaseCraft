<p align="center"><a href="README.md">English</a> · <a href="docs/translations/README.fr.md">Français</a> · <a href="docs/translations/README.es.md">Español</a> · <a href="docs/translations/README.de.md">Deutsch</a> · <a href="docs/translations/README.it.md">Italiano</a> · <a href="docs/translations/README.pt.md">Português</a> · <a href="docs/translations/README.nl.md">Nederlands</a> · <a href="docs/translations/README.pl.md">Polski</a> · <a href="docs/translations/README.ja.md">日本語</a> · <a href="docs/translations/README.zh.md">简体中文</a> · <a href="docs/translations/README.ko.md">한국어</a></p>

<div align="center">

<img src="docs/logo/png/icone-256.png" alt="BaseCraft" width="128" height="128">

<h1>BaseCraft</h1>

<p><strong>The desktop database workbench; an open-source application in the spirit of Microsoft Access.</strong><br>
Build tables, queries, forms and reports in a single file that stays a plain SQLite database.<br>
Windows · macOS · Linux</p>

<p>
<a href="LICENSE"><img alt="license: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-EF572C"></a>
<img alt="written in TypeScript" src="https://img.shields.io/badge/written%20in-TypeScript-364554">
<img alt="runs on Windows · macOS · Linux" src="https://img.shields.io/badge/runs%20on-Windows%20·%20macOS%20·%20Linux-EF572C">
<img alt="no account, no telemetry" src="https://img.shields.io/badge/no%20account-no%20telemetry-364554">
<br>
<a href="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/gdsolutions-dev/BaseCraft/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/gdsolutions-dev/BaseCraft/releases"><img alt="latest release" src="https://img.shields.io/github/v/release/gdsolutions-dev/BaseCraft?include_prereleases&label=release"></a>
</p>

<p><a href="https://gdsolutions-dev.github.io/BaseCraft/"><strong>Website</strong></a> · <a href="https://github.com/gdsolutions-dev/BaseCraft/releases">Download</a> · <a href="https://gdsolutions-dev.github.io/BaseCraft/maquettes/">UI mockups</a></p>

<img src="docs/images/screenshot.png" alt="BaseCraft startup menu form of a sample database, with buttons and a sales chart" width="900">

</div>

BaseCraft brings back the Access way of building small data applications — tables, queries, forms, reports, macros and code — with a modern interface, and without being tied to Windows. Everything a database contains lives in **a single file**, which is a plain SQLite database that any SQLite tool can still open.

> **Status: early development.** Stages A to F are complete in preview 0.9.4, Access import included. Expect breaking changes before 1.0.

## Screenshots

<table>
<tr><td align="center"><img src="docs/images/orders-form.png" alt="Form with a subform" width="440"><br><sub>Form with a subform</sub></td><td align="center"><img src="docs/images/report-preview.png" alt="Report preview with grouping and subtotals" width="440"><br><sub>Report preview with grouping and subtotals</sub></td></tr>
<tr><td align="center"><img src="docs/images/report-design.png" alt="Report Design view and Property Sheet" width="440"><br><sub>Report Design view and Property Sheet</sub></td><td align="center"><img src="docs/images/query-design.png" alt="Query Design" width="440"><br><sub>Query Design</sub></td></tr>
<tr><td align="center"><img src="docs/images/relationships.png" alt="Relationships" width="440"><br><sub>Relationships</sub></td><td align="center"><img src="docs/images/datasheet.png" alt="Datasheet, sorted and filtered" width="440"><br><sub>Datasheet, sorted and filtered</sub></td></tr>
<tr><td align="center"><img src="docs/images/macro-designer.png" alt="Macro Designer and Action Catalog" width="440"><br><sub>Macro Designer and Action Catalog</sub></td></tr>
</table>

### On Linux (Debian)

An Access database (the Northwind sample) imported on Debian:

<table>
<tr><td align="center"><img src="docs/images/linux/table-design.png" alt="Table Design on Debian" width="440"><br><sub>Table Design</sub></td><td align="center"><img src="docs/images/linux/query-design.png" alt="Query Design on Debian" width="440"><br><sub>Query Design</sub></td></tr>
<tr><td align="center"><img src="docs/images/linux/report-design.png" alt="Report Design view and Property Sheet on Debian" width="440"><br><sub>Report Design view</sub></td><td align="center"><img src="docs/images/linux/python-module.png" alt="VBA module converted to Python on Debian" width="440"><br><sub>VBA module converted to Python</sub></td></tr>
</table>

### On macOS

The same sample base on a Mac (Apple silicon), with the interface in French.

<table>
<tr><td align="center"><img src="docs/images/mac-main-menu.png" alt="Startup menu form with a sales chart, on macOS" width="440"><br><sub>Startup menu form</sub></td><td align="center"><img src="docs/images/mac-query-design.png" alt="Query Design on macOS" width="440"><br><sub>Query Design</sub></td></tr>
<tr><td align="center"><img src="docs/images/mac-datasheet.png" alt="Table datasheet on macOS" width="440"><br><sub>Table datasheet</sub></td><td align="center"><img src="docs/images/mac-python-module.png" alt="Python module in the code editor, on macOS" width="440"><br><sub>Python module</sub></td></tr>
</table>

## Why

People who manage structured data on a desktop usually end up with:

- **Excel**, which is not built for form-based data entry or related data;
- **Access**, which does the job but only runs on Windows and is prone to file corruption when shared over a network.

The goal: a good Excel user, without writing code, builds a small data-entry application in an afternoon — related tables, an entry form, a filtered query, a printed PDF report — and sends it to a colleague.

## Principles

- **Familiar.** Same object families and concepts as Access: Design view and run view for every object, QBE query grid, Datasheet, property sheets.
- **Your data stays yours.** A `.basecraft` file is an ordinary SQLite database. User tables are real SQLite tables with the names you chose; BaseCraft never puts custom functions or collations in the schema.
- **Safe by default.** No data loss after a crash; the code and macros of a file you receive do not run until you allow them.
- **Nothing to install for solo use.** No server, no Python, no extra runtime.
- **Multilingual.** Interface in 11 languages (English, French, Spanish, German, Italian, Portuguese, Dutch, Polish, Japanese, Chinese, Korean), and any other one from a language file (see [docs/translating.md](docs/translating.md)); expressions are shown in French or English.

## Architecture

<p align="center"><img src="docs/images/architecture.png" alt="BaseCraft architecture: the desktop application (Access-style interface, SQLite data engine, built-in Python, output to PDF, printing, Excel and text), the .basecraft file (a plain SQLite database, optionally split with a shared data file), and the linked sources (PostgreSQL, SQL Server, Access, other BaseCraft or SQLite files, Excel, CSV and text imports)" width="900"></p>

## What works today

- Create and open `.basecraft` files, with versioned format and migrations
- Write lock with heartbeat; a second machine opens the file read-only
- Detection of network shares and synced folders (OneDrive, Dropbox…)
- Tables: Design view (field types, keys, multi-field indexes, table validation rule, lossless changes), Table Fields tab from the Datasheet
- Datasheet: entry, sorting, filters (including Filter by Form and Advanced Filter/Sort; a sort is kept with the table and a filter stays behind Toggle Filter), a Click to Add column, Find and Replace (with Access's wildcards), deletion, per-row save; Copy (with the names of the columns, as text and as an HTML table) and Paste of one or several rows from a spreadsheet or another datasheet (Paste Append, a table of the rows refused, one Undo for the whole paste); Access's keys for records (Ctrl+' Ctrl+; Ctrl+Alt+Space, Shift+Enter, Ctrl+Z, Ctrl+A, Ctrl+- Ctrl++, F5, F8, Shift+F2, Ctrl+H)
- Field properties: Format, Default Value, Validation Rule and Validation Text, Input Mask, Lookup fields
- Relationships window with referential integrity and cascades; Expression Builder
- Expression engine with Access semantics (parser, evaluator, SQLite generator, domain functions DLookup, DCount, DSum…)
- Queries: QBE grid and SQL view (with Undo and Redo in Design view), over local tables, linked files and servers in one query, Select, Group By, Parameter and action queries (see [Queries for an Access user](docs/queries.md))
- Forms: Design view, Property Sheet, controls, Single Form, Continuous Forms, Datasheet, master/detail subforms, AutoForm
- Reports: band designer, grouping and totals, Print Preview, PDF export and printing, AutoReport; control names in expressions, Running Sum, Hide Duplicates, Filter, Order By, page header and footer rules and the On Page, On Retreat and On Error events, as in Access (see [Reports](docs/reports.md))
- Import: text files (delimited and fixed width) and Excel; a row with a bad value is kept and the value left empty, with a count; saved imports and saved exports. Export: text files, Excel, XML, PDF, Word RTF, HTML, dBASE, Word Merge, an ODBC database and one object to Access, from the External Data tab or the Navigation Pane. Cut, Copy and Paste of objects
- Linked tables: link the tables of another BaseCraft file or a SQLite file, Linked Table Manager; a linked table opens in Design view read-only, after a warning (as in Access)
- Linked Access databases (`.accdb`, `.mdb`, password-protected ones too): link their tables read-only, refreshed when the file changes
- Access import without Microsoft Access ("File only": keys, indexes, field properties, protected files; limits in [docs/access-import.md](docs/access-import.md))
- System tables (`bc_objects`, `bc_fields`... ) can be queried read only, like MSysObjects in Access (see [docs/system-tables.md](docs/system-tables.md))
- Linked text files (CSV, delimited, fixed width) and Excel sheets (`.xlsx`): read-only, refreshed when the file changes (see [docs/linked-files.md](docs/linked-files.md))
- Split database: Database Tools › Split Database moves the tables to a shared data file; several workstations enter data in it at the same time, with Access's Write Conflict dialog and refresh interval (see [Split database and shared data file](#split-database-and-shared-data-file))
- PostgreSQL linked tables: External Data › PostgreSQL links server tables over TLS; datasheets, forms and queries on them run on the server, and two people editing the same record get the Write Conflict dialog (see [PostgreSQL linked tables](#postgresql-linked-tables))
- SQL Server linked tables: External Data › SQL Server links server tables (SQL login, encrypted connection, named instances) the same way (see [SQL Server linked tables](#sql-server-linked-tables))
- Move to a server: Database Tools › Move Data › To a Server moves every local table (structure, data, keys, indexes, relationships) to PostgreSQL or SQL Server after a backup copy, replaces them with linked tables that keep their captions, formats and rules, and shows a report; External Data › Import › PostgreSQL / SQL Server copies server tables into local ones (see [Move to a server](#move-to-a-server))
- Pass-through queries: Query Type › Pass-Through sends a text in PostgreSQL's or SQL Server's own language to the server as typed, with a read-only result for datasheets, forms and reports or an action run after *Enable Content* (see [Pass-through queries](docs/postgresql.md#pass-through-queries)); the same on an ODBC source, with remembered logins and no prompt for a source without login (see [ODBC sources](docs/odbc.md))
- Python (Pyodide, offline, numpy and pandas included): modules, Immediate window (Ctrl+G), `msgbox` and `inputbox`, Ctrl+Break (see [Python](docs/python.md))
- Themes: six built-in themes with light and dark palettes, Themes, Colors and Fonts galleries (all matching objects, this object only, default), your own saved themes (see [Themes](docs/themes.md))
- Images: a shared image gallery stored in the database (PNG, JPEG, GIF, WebP, 1 MB), Insert Image with Browse, replace and delete, form and report background pictures (size mode, alignment, tiling), Image control alignment and tiling, command button pictures, `basecraft-cli resources` (see [Images](docs/images.md)) and [the command line](docs/command-line.md)
- Charts: Insert Modern Chart (Column, Bar, Line, Area, Pie, Radar, Combo, Doughnut, Arc, Scatter, Bubble, Box and Whisker, Funnel, Pareto, Waterfall, Word Cloud; clustered, stacked, 100 % for the first four), Chart Settings, Link Master/Child, drawn in forms and printed in report PDFs in the theme's colours (see [Charts](docs/charts.md))
- Layouts and Layout view (Mode Page) for forms and reports: Stacked and Tabular layouts, merge and split, gridlines, margins, padding, anchoring, empty cells (see [Layout view](docs/layout-view.md))
- Export to Access: File › Save As › Access Database (`.accdb`) writes the tables, data, relationships, queries, forms, reports, macros and VBA code. It needs Windows with Microsoft Access; other systems write a folder to finish there
- In a web browser (experimental): forms and reports used from Chrome or Edge, served by your own PC (File › Serve on the network) or by a server with Docker or Node.js (see [docs/web.md](docs/web.md))
- Save As, Compact and Repair; `.basecraft` file association
- Ribbon with KeyTips, navigation pane (select several objects, rename in place), tabs, light and dark themes; File › Info; any font installed on the computer in forms and reports
- File › Options: workstation settings (confirmations, recent databases, last database at startup, default folder) and database options (menus, shortcut menus, special keys, status bar, tabs, compact on close), plus Enter and arrow keys, datasheet gridlines, width and font, four-digit years and Find defaults, object designers' defaults (new field type and size, AutoIndex, AutoJoin, designer fonts, selection behavior) and default print margins, Name AutoCorrect (track, perform, and log renames) and the property update options

## Roadmap

| Stage | Content |
|---|---|
| **A — Replace Excel** ✅ | Tables, relations and expressions, queries (QBE + SQL), forms, reports with PDF export, CSV/Excel import and export, installers |
| **B — Automate and distribute** ✅ | Events, macros, AutoExec, runtime mode (`.basecraftr`: run a database without design access) |
| **C — Work together** ✅ | Linked tables on PostgreSQL, SQL Server, SQLite and Access; split database and shared data file with optimistic locking; pass-through queries; migration wizard to a server |
| **D — Python** ✅ | Python code (Pyodide) in place of VBA, with BaseCraft objects: modules, Immediate window, events, Python functions in expressions, Convert Macros to Python |
| **E — Access import** ✅ | Tables, data, relationships, queries, forms, reports and macros from `.mdb` / `.accdb`, linked tables relinked, VBA converted to Python (what cannot be converted is marked with a TODO), with an import report; everything is read from the file itself, on Windows, macOS and Linux (a protected VBA project is not read); Microsoft Access (Windows) or an export folder made with it can still be used |
| **F — Last form and report features** ✅ | Tab order, themes, images, charts (ECharts) |
| **G — Browser runtime** (experimental, 0.9.0) | Forms and reports used in a web browser (no design), on a PostgreSQL or SQL Server back end, with accounts and rights |

Not planned: running VBA (it is translated to Python at import), concurrent design by several people, design in a web browser, a mobile version.

## Download

BaseCraft is free and open source ([AGPL-3.0](LICENSE)). Preview builds for Windows, macOS and Linux are on the [Releases page](https://github.com/gdsolutions-dev/BaseCraft/releases). They are early previews: keep backups of important data.

- **Windows:** `BaseCraft-x.y.z-win-x64.exe` (installer) or `.zip` (portable). The builds are signed by SARL IN SET. As the certificate is new, Windows SmartScreen may still warn you for a while: choose *More info*, then *Run anyway*.
- **macOS (Apple silicon):** `BaseCraft-x.y.z-mac-arm64.dmg` or `.zip`, signed and notarized by Apple. macOS opens it without a warning (checked on a Mac with version 0.8.0).
- **Linux:** `BaseCraft-x.y.z-linux-amd64.deb` (`sudo apt install ./BaseCraft-x.y.z-linux-amd64.deb`), `BaseCraft-x.y.z-linux-x86_64.AppImage` (make it executable, then run it) or `.tar.gz`. Also for ARM64: `-linux-arm64.deb`, `-linux-arm64.AppImage` and `-linux-arm64.tar.gz`. **Not tested on an ARM machine yet:** please report any problem in the issues.

### Runtime mode: `.basecraftr` files

Like Access's `.accdr`, a base saved with the extension **`.basecraftr`** opens in **runtime mode** in BaseCraft: no Design view, no design tools, no Access import, run mode always on, and no Shift bypass of the startup options. It is the same file format as `.basecraft` (an ordinary SQLite database), so BaseCraft is the only thing your users install. BaseCraft is free.

1. **Prepare the base** in BaseCraft, under File › Options › Current Database: set **Application Title**, choose the form shown at opening in **Display Form**, and clear **Display Navigation Pane** if users should stay in your forms. A macro named `AutoExec` runs at each opening, after the startup form.
2. **Preview it:** tick **Open in run mode**, then close and reopen the base. Hold Shift while opening to bypass the startup options.
3. **Save it for runtime:** File › **Save for runtime (.basecraftr)**. It writes a checked copy and leaves your own base open; keep your `.basecraft` file to design.
4. **Give the `.basecraftr` file** to its users, who install BaseCraft from the [Releases page](https://github.com/gdsolutions-dev/BaseCraft/releases). A double-click opens it in runtime mode (BaseCraft registers `.basecraftr`; on Linux it declares `application/x-basecraft-runtime`).
5. **Macros and action queries:** each user clicks **Enable Content** once, or an administrator trusts the folder (see below).
6. **Several users:** split the base with **Split Database**, then put the data file and the front-end on a share. Save the front-end for runtime; BaseCraft opens a `.basecraftr` front-end on a share from a local copy; replace the front-end on the share and each workstation takes the new version at its next opening.
7. **After updating BaseCraft:** open the `.basecraft` once to upgrade it, then save it for runtime again. A `.basecraftr` base never upgrades the format and is refused when it needs it.

More on what runtime mode hides and refuses: [docs/runtime.md](docs/runtime.md). Runtime mode prevents design changes; it does not protect the data. A `.basecraftr` file remains an ordinary SQLite database and, unless the base hides it, the Navigation Pane lists every object. In Access you rename `.accdb` to `.accdr`; in BaseCraft you use File › Save for runtime, which writes a checked copy (`VACUUM INTO`) and keeps your `.basecraft` open for design.


### Macros, action queries and trusted folders

Action queries, Python and the macro actions that write or reach outside the database (SetValue, RunSQL, RunCode, SetWarnings, Echo, imports and exports, mail, printing, opening a module, and copying, deleting, renaming or saving objects) in a base you open are blocked until you click **Enable Content** in the security bar, or until the file is in a folder an administrator has trusted. As in Access, a macro that uses only safe actions (open a form or report, message box, filters, temporary variables…) runs at once, AutoExec included. Bases created before 0.3 that already hold saved action queries ask once.

Administrators list trusted folders in a system file that BaseCraft only reads:

- Windows: `%ProgramData%\BaseCraft\trust.json`
- macOS: `/Library/Application Support/BaseCraft/trust.json`
- Linux: `/etc/basecraft/trust.json`

```json
{ "trustedFolders": [{ "path": "D:\\Bases\\Compta", "subfolders": true }] }
```

Create the folder holding this file with write permission for administrators only, or any user could trust their own folders.

### New version notice

BaseCraft never contacts the network on its own. At the first start it asks, once and without obligation, whether you want to be told when a new version is out. The answer is No until you say Yes; you can change it under File › Options › General › New versions, where **Check now** is also found. When it is on, BaseCraft asks GitHub for the public list of this repository's releases (`api.github.com/repos/gdsolutions-dev/BaseCraft/releases`), once a day at most, from its main process: no cookie, no identifier, a generic `User-Agent`, 10 seconds and 1 MB at most. Nothing about you or your databases is sent; GitHub sees your IP address, as for any web page. A failure is silent. When a newer version exists, a discreet band says so, with **What's new** (opens that release's page in your browser), **Later** and **Skip this version**. BaseCraft downloads and installs nothing. A release whose notes hold the marker `<!-- basecraft:important -->` (data loss or security) gets a more visible band that cannot be skipped for good. Runtime bases (`.basecraftr`), the command line, the web server and browsers never check. An administrator turns the notice off for everyone with `"updateCheck": false` in the trusted-folders file above.

### Split database and shared data file

Database Tools › Split Database moves the tables of a base to a data file (`<name>_donnees.basecraft`, or `<name>_data.basecraft` in English) and turns the base into a front-end that links to them; a backup of the original is made first. Put the data file on a shared folder, give every workstation the front-end, and several people enter data in the same tables at the same time:

- **Supported: Windows workstations on a Windows share only.** On the Windows server (or PC) that holds the data file, turn off opportunistic locks and leasing once, in PowerShell run as administrator, as for Access databases on a share:

  ```powershell
  Set-SmbServerConfiguration -EnableOplocks $false -EnableLeasing $false
  ```

  This support matrix comes from a concurrent-write spike run on one PC over a virtual network; the validation on two real machines is pending.

- **Not supported:** Samba shares (a NAS, a Linux server). Linux and macOS workstations open a data file on a network share **read-only**: their SMB client cannot take SQLite's write lock.
- **Size:** 10 to 20 workstations on a local network. Every workstation must run a BaseCraft release that has the shared data file, or a later one: an older release does not know the shared mode and gets no write-conflict check.
- **Paths:** use UNC paths (`\\server\share\Ventes_donnees.basecraft`) rather than mapped drive letters, which differ from one PC to another.
- **No synchronized folder** (OneDrive, Dropbox, Google Drive…): sync tools copy half-written files, so a data file there opens read-only.
- **Structure changes** (a new field, a relation, Compact and Repair) need the data file to yourself: open the data file itself, not a front-end; while others are connected, BaseCraft names them and refuses the change. Entering data, forms, queries and reports work while others are connected.
- **Record locking:** *No locks*, as Access's default: when two people change the same record, the second save shows the Write Conflict dialog (Save Record, Copy to Clipboard, Drop Changes). Workstation options (File › Options › Client Settings › Advanced): default open mode, refresh interval (60 s by default), number of update retries and update retry interval.
- **One front-end per workstation with the full application.** BaseCraft (the full application) opens a front-end in place, with its exclusive lock: give each workstation its own copy of the front-end (on its own disk, or its own file on the share). Two people who open the same front-end file with the full application get it the way any base works: the second one reads only, its links to the data file included.
- A **`.basecraftr`** base opens a front-end from a share through a local copy (in its user data folder), copied again when the original changes: only runtime mode does this copy for you. Republish the front-end on the share and each workstation takes the new version at its next opening.

### PostgreSQL linked tables

External Data › PostgreSQL links the tables of a PostgreSQL server, as Access links ODBC tables. Datasheets, forms and queries on them run on the server, and the server checks and stores every write. When two people change the same record, the second save shows the Write Conflict dialog. The full reference (types, the functions a query can use on a server, the differences from Access) is in [docs/postgresql.md](docs/postgresql.md).

- **Requirements:** PostgreSQL 14 or later; a login with `SELECT`, `INSERT`, `UPDATE` and `DELETE` on the linked tables; a primary key on each table you want to edit (a view or a table without one opens read-only).
- **TLS:** *Encrypted, certificate checked (recommended)* (the default) needs the server's certificate to be trusted by the workstation: install the certificate of its authority in the system's store. *Encrypted, certificate not checked* encrypts without checking it. *Not encrypted* is for a trusted network only.
- **Passwords:** each user logs in with their own PostgreSQL login. The password is never written into the front-end. With *Remember the password on this workstation* (ticked by default), it is encrypted with the operating system's protection (safeStorage: Windows: your account's DPAPI; Linux: the desktop's keyring) and kept in `credentials.json` in BaseCraft's user data folder. A remembered password is tied to the link's TLS mode: after a change of mode, it is asked once more.
- **Linux without a keyring** (no GNOME Keyring or KWallet, as on a minimal install): BaseCraft never stores the password in a weaker form. *Remember the password on this workstation* is disabled, with an explanation, and the password is asked at each session.
- **What runs on a server:** datasheets, forms and queries on one or several joined server tables, including data entry through a query on several tables (orders joined to their customers: one server transaction, all or nothing). Action queries (Append, Update, Delete: one server transaction) and crosstab queries run on the server too; Make-Table queries do not. A function BaseCraft cannot translate for PostgreSQL (`Format`, for example) is refused with a message that names it, and the query is not sent. A query may mix local tables, linked files and server tables, as in Access (see *Queries over several sources* in `docs/linked-files.md`).
- **Case and accents:** text comparisons ignore case, as in Access. On a server whose character classification (`LC_CTYPE`) is `C`, accented capitals such as `É` are not folded: there, `ÉTÉ` and `été` differ. A server created with a UTF-8 locale or an ICU collation folds them.
- **One front-end per workstation:** give each workstation its own copy of the front-end, as for a split database.

### SQL Server linked tables

External Data › SQL Server links the tables of a SQL Server database as PostgreSQL's do: queries run on the server and the server checks and stores every write. The full reference (types, collations, the functions a query can use, locking, pass-through queries, limits) is in [docs/sqlserver.md](docs/sqlserver.md).

- **Requirements:** SQL Server 2016 or later, Azure SQL Database or Managed Instance; a SQL Server login (Windows and Microsoft Entra authentication are not supported) with `SELECT`, `INSERT`, `UPDATE` and `DELETE` on the linked tables; a primary key on each table you want to edit (a view or a table without one opens read-only).
- **Encryption:** *Encrypted, certificate checked (recommended)* (the default) needs the server's certificate to be trusted by the workstation. *Encrypted, trust the server certificate* encrypts without checking it (SQL Server's self-signed certificate). *Not encrypted* is for a trusted network only.
- **Named instances:** type `host\instance` (for example `serveur\SQLEXPRESS`) in the *Server* box; the port is then found through the SQL Server Browser service (UDP 1434).
- **Passwords:** as for PostgreSQL: each user logs in with their own login; the password is never written into the front-end; *Remember the password on this workstation* keeps it encrypted with the operating system's protection, and never on Linux without a keyring.
- **Conflicts:** a table with a `rowversion` column is checked on it; one without is checked on the values read (except `float`, `real` and long text columns), as Access does.

### Move to a server

Database Tools › Move Data › To a Server (Move to Server Wizard) moves an application's tables to PostgreSQL or SQL Server, as Access's Upsizing Wizard does. The full guide (what moves, the type table, what stays in the front-end, the safety rules, the report, the limits) is in [docs/server-migration.md](docs/server-migration.md).

- **What moves:** every local table, with its data, primary key, required fields, literal defaults, indexes and enforced relationships (cascades included; on SQL Server, a cascade that would give a table two paths is created without cascade and the report says so). AutoNumbers continue after the largest number ever given. SQL Server tables get a `bc_rowversion` column for exact conflict checks.
- **Safety:** a backup copy of the base is made first; the server side is one transaction, so a failure, a lost connection or Stop leaves nothing on the server; then every local table is replaced by its link in one local transaction, or none is.
- **What stays in the front-end:** validation rules, expression defaults and Allow Zero Length are checked by BaseCraft on every write, not by the server: other programs writing to the tables bypass them. Queries, forms, reports and macros stay in the front-end; the report lists the queries the server cannot run.
- **Afterwards:** the base is a front-end application: give it to the workstations, where runtime mode (a `.basecraftr` file) opens it from a local copy, and several people enter data at the same time with the Write Conflict dialog.
- **Import:** External Data › Import › PostgreSQL / SQL Server copies server tables into new local tables (data, types and key; not the other indexes).

### Reading a `.basecraft` file from Power Query

A `.basecraft` file is an ordinary SQLite database, so Excel and Power BI can read its tables through an ODBC driver. Power Query has no built-in SQLite connector.

1. Install a SQLite ODBC driver (for example the [SQLite ODBC Driver](http://www.ch-werner.de/sqliteodbc/)), in the same bitness (32 or 64 bit) as Excel or Power BI.
2. In Power Query, open the Advanced Editor and use:

```m
let
    // Path of the SQLite file
    Path = "file.basecraft",

    // Connection string (driver name exactly as listed in the ODBC administrator)
    Connection = "Driver={SQLite3 ODBC Driver};Database=" & Path & ";",

    // Source: navigator of tables and views
    Source = Odbc.DataSource(Connection, [HierarchicalNavigation = true])
in
    Source
```

- Use the full path of the file, and add `ReadOnly=1;` to the connection string if BaseCraft has the file open.
- SQLite stores dates as text or numbers: convert the columns in Power Query.
- Power BI Service needs an on-premises data gateway with the driver installed.

## Build from source

Requirements: [Node.js](https://nodejs.org/) 24 or later (BaseCraft uses the built-in `node:sqlite`). Linked ODBC tables need the ODBC helper, a small C program: `npm run build:odbc-helper` builds it with this computer's C compiler (on Linux and macOS, with unixODBC's headers: `unixodbc-dev` on Debian, `brew install unixodbc` on macOS). The `dist:*` scripts build it for their targets with [zig](https://ziglang.org/download/) on the `PATH` (CI uses 0.17.1); see [ODBC sources](docs/odbc.md#the-odbc-helper).

```sh
npm install
npm run dev        # start the app in development mode
npm test           # unit tests (Vitest)
npm run test:access # the tests that start real (hidden) Microsoft Access: Windows with Access only, skipped by npm test
npm run typecheck  # TypeScript checks
npm run e2e        # end-to-end tests (Playwright + Electron)
npm run dist:win   # Windows installer and zip, in dist/ (run on Windows)
npm run dist:linux # Linux .deb, AppImage and tar.gz (x64 and ARM64), in dist/ (run on Linux)
npm run dist:mac   # macOS dmg and zip (arm64), in dist/ (run on macOS)
```

Stack: Electron, React, TypeScript, Vite, Glide Data Grid, SQLite.

## Documentation

- [UI mockups](https://gdsolutions-dev.github.io/BaseCraft/maquettes/)
- [The command line (`basecraft-cli`): build and change databases from a JSON script, for scripts and AI agents](docs/command-line.md)
- [PostgreSQL linked tables](docs/postgresql.md)
- [SQL Server linked tables](docs/sqlserver.md)
- [Move an application to a server](docs/server-migration.md)
- [Run it on the web (operator guide: Docker, HTTPS, accounts, backup)](docs/web.md)

## License

[GNU Affero General Public License v3.0](LICENSE).

Microsoft Access is a trademark of Microsoft Corporation. BaseCraft is an independent project, not affiliated with or endorsed by Microsoft.
