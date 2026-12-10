# Repairing a damaged database, copying objects between databases

## Repair

A BaseCraft database is a SQLite file. When some of its pages are overwritten, truncated or lost (a copy cut short, a disk or a network share that failed), SQLite
refuses the whole file. **Repair** saves what can still be read into a **new** file and tells exactly what is lost, as Access's *Compact and Repair* does.

- **Where it is offered.** *File › Open* on a file that cannot be read; *Database Tools › Compact and Repair Database* on a base whose pages cannot be read or whose
  integrity check lists problems; the command line: `basecraft-cli repair FILE.basecraft [--out NEW.basecraft]`. Nothing is repaired without the question.
- **What it does.** The damaged file is copied to a scratch file beside the new one, then read table by table: rows by ranges of the row number, around the
  damaged pages (a page that cannot be read loses its own range of rows and nothing else); the rows of a page whose parent page is lost go back to the one table
  they can belong to; the design of each table is kept in BaseCraft's own `bc_*` tables, so a table whose definition is lost is made again from it, and a table
  whose design is lost is described again from its columns. When SQLite cannot even load the list of tables (a damaged schema page, the first page gone), the
  pages are read to find the tables. Then the indexes, the relationships and the autonumber counters are made again, and the children without parents are listed
  (they are kept).
- **What it never does.** It never changes the damaged file and never writes it over: the new file is named `<name>.repaired-<date>-<time>` beside it. It checks the
  free space first (about twice the size of the file), and the result passes SQLite's integrity check before it is put in place.
- **The report.** A window (and a table *Recovery Errors* in the new base when something is missing) says, for each table, the rows saved and the rows lost, as
  an exact number when an intact index tells it and otherwise as a range of row numbers; and the objects, pictures and attachments lost. The word *repaired* is used
  only when nothing is missing. A long text, an object or a picture that a damaged page left its mark on (zeros, unreadable characters, a picture whose checksums
  fail) is listed too: SQLite has no checksum, this is all that can be told.
- **Command line.** Exit code 0: everything was read; 3: the new file was written but some data is lost (the report says which); 1: refused (not enough room, a newer
  format…); 2: usage. `--json` gives the whole report.
- **Time.** A base that SQLite reads without error is copied by one statement per table; a damaged one is read in ranges and takes longer.

## Copying objects between databases

Tables (with their design, indexes, lookups, descriptions, datasheet layout, data macros, and their data), queries, forms, reports, macros and modules can be
copied from one BaseCraft database to another, in three ways:

- *External Data › Import & Link › Objects from BaseCraft*: the window of Access, a tab per kind with *Select All*, and the options: relationships, *Definition and Data* or
  *Definition Only*, queries as queries or as tables (a select query without parameters is run in the source and kept as a table), the groups of the Navigation Pane.
- Right click on an object › *Export › BaseCraft Database*: the same window on this database, the object ticked, to another file.
- *Copy* on the Navigation Pane in one window, *Paste* in another window (another database): the window opens on the first database with the object ticked.

A name that is taken is renamed with a number (`Customers1`), as Access does; what is already in the target is never changed. The pictures of the gallery an object
uses come with it (renamed, in the object, when the target has another picture of that name), the multivalued tables come with their table, the attachments are copied
as sets of their own, an object without a theme of its own keeps the theme of its database. What an object names and the target does not have (a table, a query, a
subform, a picture) is told, and when the source has it, offered for copy in the same go.

**Security.** The other file is someone else's file. It is only read (a read-only connection; an older format is read through an upgraded temporary copy, the file is
not touched), nothing of it runs (no macro, no event, no data macro), and no path is trusted: the page can only name a file that a dialog returned. What arrives is
active content like any other: the approval of the database does not cover it, so the security bar asks again, exactly as after an import from Access. A
`.basecraftr` (its design is closed) is refused, as Access refuses an `.accde`; a database of a newer format is refused; a database in use by another window is read
as it is on disk, and written only under its lock. Linked tables are not offered (they point to a file, not to data of the database).

## Long operations take the window

An export (to a file, to a server, to another BaseCraft file, to an Access database, to PDF, a mail merge), a copy of the whole base, Compact and Split keep the window to themselves while they run, as Access does: the mouse, the keys, the ribbon, the shortcuts, the tabs and the close button do nothing. The status bar, which stays alive above a light veil, shows on one line what runs, a bar, the numbers, the time elapsed and **Cancel**; the focus is on Cancel and Esc, pressed once, does the same. A click elsewhere makes the line blink once. Other windows (another base) are not blocked.

- A script (a macro or Python) of the same window that writes meanwhile waits for the export to end.
- The data is read page by page, in short reads: a colleague saving to the same shared file is never kept waiting. If somebody did write meanwhile, the result box says so (« The database was changed by another user during the export: the file may mix records from before and after ») and offers **Export again**.
- Known and accepted: another process may wait some seconds for its commit during a large export (the journal mode stays DELETE, as before); it never fails.
- Cancel, Esc and Ctrl+Break stop only the work the line names. When that means restarting the data process (a slow query), the reads of other objects (a form's page, a count, another query) that waited behind it are sent again by themselves, once, and answer as if nothing had happened; a write that waited is refused with its message and never sent twice. An Esc pressed in the first instants of a job, before its line is on screen, is kept and applied as soon as the job arrives.
- A page reloaded during an export, a Save As, a backup, Compact, Split or an Access export gets the veil and the line back, and the same end message at the end (Save As: the base itself shows it is now the copy). What was typed or clicked during an export is dropped, never played into the window afterwards.
- Cancel is honoured at any moment, including the rendering of a PDF; nothing is written and a file already there is kept. Copies to another BaseCraft file and the folder form of the Access export cannot be cancelled and show no Cancel button.
- Imports, Repair and Copy Objects keep their own dialogs with the same bar and numbers.
