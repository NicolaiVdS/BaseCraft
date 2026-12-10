# Linked text files and Excel sheets

BaseCraft links a text file (CSV, delimited or fixed width) or an Excel sheet the way Access does. The link appears in the Navigation Pane as a linked table. Tables, queries, forms, reports and exports read it as a table, but only to read: it cannot be changed from BaseCraft (see *Read-only* below). Use it for a price list or an export from another program, refreshed by dropping a new file in the same place.

## Link a file

1. Open External Data and choose Text File or Excel.
2. Pick the file. For Excel, pick the sheet.
3. Choose *Link to the data source by creating a linked table* instead of the import choices.
4. Go through the wizard: the same steps as a new table, without the primary key step. Each field keeps its name and type and can be skipped. A skipped field is not part of the link. A field cannot be indexed.
5. Name the table. The wizard proposes the file name without its extension (text) or the sheet name (Excel).

One linked table per sheet: link a workbook twice to use two of its sheets. The file cannot be the database that is open.

## Read-only

Both links are read-only, as in Access. A change typed in a datasheet or sent by a query is refused. BaseCraft never writes to the file, and never creates a lock file or any other file beside it.

## Refresh when the file changes

The file is read into memory when the link is used. When its size or modification time changes, the next read shows the new content, without Refresh. If the file is gone, the Linked Table Manager shows *File not found* and the link reads again when the file is back. Refresh Link rebuilds the copy at once.

A text file bigger than 100 MiB is refused at the first step of the wizard (*This file is larger than 100 MB: it cannot be linked. You can import it into a table instead.*); a linked file that grows past the limit shows *File cannot be read*. A text file over that limit can still be imported, whatever its size. An Excel workbook has the same 100 MiB limit for import (*This workbook is larger than 100 MB.*).

## The link keeps its settings

The settings you chose in the wizard are stored in the link: delimiter, qualifier, header row, encoding, date order, decimal and thousands separators, and each field's name and type. BaseCraft never guesses them again from the file. An encoding left on automatic is resolved once, when you link.

- **A value that does not fit its field's type reads as Null** (Access shows `#Num!`). A short text longer than its field's size is cut.
- **With a header row, columns are matched by name** (case and accents as in field names). Inserting or reordering columns in the file does not move values between fields. A column renamed in the file reads as Null in its field, and a new column is ignored.
- **Without a header row, columns are matched by position.** The file is trusted to keep its column order.
- A missing column reads as Null.
- For Excel, a sheet that is no longer in the workbook shows *Table missing from the source*.

## Relink and Convert to Local Table

- **Change Source…** (in the Linked Table Manager) moves the link to another file of the same kind. The link keeps its settings. An Excel target must be a workbook that holds every linked sheet. A text target is refused when it is a database (BaseCraft, SQLite or Access) or a workbook. Any other file is accepted and reads as Null where values do not fit.
- **Convert to Local Table** imports the current content into a local table, which can then be edited.

## Not supported

- Writing to the file.
- Excel `.xls` files (only `.xlsx` and `.xlsm`), named ranges, and a range inside a sheet.
- A primary key, indexes or enforced relationships on the link.
- Saved link specifications.
- The generic Link dialog does not list these files: use the Text File and Excel wizards.

A front-end that holds these links opens in an older BaseCraft with the links reported as unsupported; nothing is rewritten.

## A table whose name is taken (BaseCraft, SQLite and Access files)

In the Link dialog, a table of a BaseCraft, SQLite or Access file whose name is already used in your database (a table, a query or another link) is no longer greyed out. Tick it: its line shows the name it will have (`Employees1`), which you can edit. A name that is empty, invalid, used here or typed on another line is said on its line, and nothing is linked until every name is right. Select All ticks these tables too.

The link behaves as any table under its new name: datasheet, queries, forms, reports and Python know it by that name. The Linked Table Manager shows *Name in the file* beside it, Refresh Link and Change Source find the table by that name in the file, and Convert to Local Table gives the local table the link's name.

## Queries over several sources

A query may read tables from several places at once, as in Access: a local table joined with a linked one, linked tables of two different data files, a text file or an Excel sheet with a table, an Access database or an ODBC table with a local one, and, with a server table, a PostgreSQL or SQL Server table. Saved queries, the SQL view, the design grid, subqueries, UNION, totals, crosstabs, parameters, domain functions, form and report sources, combo box Row Sources, exports, Python, macros and the command line all accept them, and a saved query over several sources can be used in another query.

- **Linked BaseCraft, SQLite, Access, text, Excel and ODBC sources** are read where they are: the query runs with their tables attached, nothing is copied. A query can read up to 10 such sources besides this database (SQLite's own limit); past that it is refused with that number. A linked file on another computer is opened only when the database's content is enabled, as for any use of the link; a missing or locked file is said by name, and a table of the same name in two sources is told apart by its link.
- **Server tables (PostgreSQL, SQL Server)** cannot be attached: the rows a query needs are read first, into a temporary table, with only the columns the query uses. A criterion on a number or a date of that table alone is sent to the server; a criterion that compares a text is never sent, so the text rules (case, trailing spaces, ß = ss) are those of BaseCraft and not the server's. When a join drives the table by a whole-number key and the keys of the other side are fewer than half its rows, only those keys are asked for, in groups. The query then runs on this copy, so a date, a number, a Yes/No or a text compares exactly as in a local query. Nothing is kept after the query. A server table that would bring more than 500,000 rows is refused with its size: add a criterion that sends fewer rows. (A query over ONE server table is still compared by the server, as in Access with an ODBC link.)
- **Action queries** read over every source and write in the source of their target, through that source's own rules (validation, keys, relations, data macros, conflicts with other users): an Append can put local rows into a linked table or into a server table, or the reverse, an Update or Delete can find its rows with a table of another source (a server table's rows are found by their key), and a Make-Table builds a local table from any source. One query writes one source, in one transaction: if one row is refused everything of that run is undone (the dialog counts the rows that could not be added by cause, as in Access, and answering *Yes* to *Run the query anyway?* skips them).
- **Editing the result.** A result over several sources is editable when each table it writes is a table of a file or of this database (never a server table in the join: that result is read-only). Each table is written through the write layer of its own source, in one transaction on each; a refusal anywhere undoes every table. The parents of a new record, or of a changed link, are found by the link values typed. Another user's change to the record is shown in the conflict window.
- **Lookup lists and Limit To List** of a datasheet field read a linked table, or a query over several sources, as Row Source (a server table as Row Source is still not read).
- **Relationships.** The Relationships window offers linked tables too: a relationship with one is shown and used by the query designer to join, never enforced (no integrity, no cascade), as in Access.
- **Freshness.** What another user writes in a linked source is seen at the next read, as for a linked table. A text-key join over a large linked file builds its key table once and again only when the file changes.
