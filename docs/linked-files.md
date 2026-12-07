# Linked text files and Excel sheets

BaseCraft links a text file (CSV, delimited or fixed width) or an Excel sheet the way Access does. The link appears in the Navigation Pane as a linked table. Tables, queries, forms, reports and exports read it like any other table. Use it for a price list or an export from another program, refreshed by dropping a new file in the same place.

## Link a file

1. Open External Data (« Données externes ») and choose Text File (« Fichier texte ») or Excel.
2. Pick the file. For Excel, pick the sheet.
3. Choose « Lier à la source de données en créant une table liée » instead of the import choices.
4. Go through the wizard: the same steps as a new table, without the primary key step. Each field keeps its name and type and can be skipped. A skipped field is not part of the link. A field cannot be indexed.
5. Name the table. The wizard proposes the file name without its extension (text) or the sheet name (Excel).

One linked table per sheet: link a workbook twice to use two of its sheets. The file cannot be the database that is open.

## Read-only

Both links are read-only, as in Access. A change typed in a datasheet or sent by a query is refused. BaseCraft never writes to the file, and never creates a lock file or any other file beside it.

## Refresh when the file changes

The file is read into memory when the link is used. When its size or modification time changes, the next read shows the new content, without Refresh. If the file is gone, the Linked Table Manager (« Gestionnaire de tables liées ») shows « Fichier introuvable » and the link reads again when the file is back. Refresh Link (« Actualiser le lien ») rebuilds the copy at once.

A file bigger than 100 MiB is not linked (the link shows « Fichier illisible »). A text file over that limit can still be imported, up to 2 GiB. An Excel workbook has the same 100 MiB limit for import (« Ce classeur dépasse 100 Mo »).

## The link keeps its settings

The settings you chose in the wizard are stored in the link: delimiter, qualifier, header row, encoding, date order, decimal and thousands separators, and each field's name and type. BaseCraft never guesses them again from the file. An encoding left on automatic is resolved once, when you link.

- **A value that does not fit its field's type reads as Null** (Access shows `#Num!`). A short text longer than its field's size is cut.
- **With a header row, columns are matched by name** (case and accents as in field names). Inserting or reordering columns in the file does not move values between fields. A column renamed in the file reads as Null in its field, and a new column is ignored.
- **Without a header row, columns are matched by position.** The file is trusted to keep its column order.
- A missing column reads as Null.
- For Excel, a sheet that is no longer in the workbook shows « Table absente de la source ».

## Relink and Convert to Local Table

- **Change the source** (« Changer la source… », in the Linked Table Manager) moves the link to another file of the same kind. The link keeps its settings. An Excel target must be a workbook that holds every linked sheet. A text target is refused when it is a database (BaseCraft, SQLite or Access) or a workbook. Any other file is accepted and reads as Null where values do not fit.
- **Convert to Local Table** (« Convertir en table locale ») imports the current content into a local table, which can then be edited.

## Not supported

- Writing to the file.
- Excel `.xls` files (only `.xlsx` and `.xlsm`), named ranges, and a range inside a sheet.
- A primary key, indexes or enforced relationships on the link.
- Saved link specifications.
- The generic Link dialog does not list these files: use the Text File and Excel wizards.

A front-end that holds these links opens in an older BaseCraft with the links reported as unsupported; nothing is rewritten.

## A table whose name is taken (BaseCraft, SQLite and Access files)

In the Link dialog, a table of a BaseCraft, SQLite or Access file whose name is already used in your database (a table, a query or another link) is no longer greyed out. Tick it: its line shows the name it will have (`Employees1`), which you can edit. A name that is empty, invalid, used here or typed on another line is said on its line, and nothing is linked until every name is right. Select All ticks these tables too.

The link behaves as any table under its new name: datasheet, queries, forms, reports and Python know it by that name. The Linked Table Manager shows « Nom dans le fichier » (the name in the file) beside it, Refresh Link and Change Source find the table by that name in the file, and Convert to Local Table gives the local table the link's name.
