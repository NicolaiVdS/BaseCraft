# Import from Access without Microsoft Access

External Data › Access (or File › Open on an `.mdb` / `.accdb` file) imports the tables, data, relationships, queries, forms, reports, macros and VBA modules of an Access database. On a Windows PC with Microsoft Access installed, BaseCraft can ask Access for the exact structure. Everywhere else (Linux, macOS, Windows without Access) it reads the file itself. In the import dialog the choice is **File only**.

## What File only reads

Everything comes from the file, with no Access and no other program:

- the tables and their data;
- the keys and indexes (primary key, unique, descending fields), and the relationships with their referential integrity;
- the field and table properties: caption, description, format, input mask, decimal places, default value, validation rule and text, required, allow zero length, and lookup lists;
- calculated fields, with their expression (one BaseCraft cannot compute keeps its values, and the report says they are no longer recalculated). Versions up to 0.8.2 read wrong values in calculated fields (0, 30/12/1899, garbled text): see [Databases imported with 0.8.2 or earlier](#databases-imported-with-082-or-earlier). Linked tables are right again at the next refresh;
- empty fields of the records that are older than a field added to their table. Versions up to 0.8.2 could put a meaningless value there (-805303809 for an empty number): see [Databases imported with 0.8.2 or earlier](#databases-imported-with-082-or-earlier). Linked tables are right again at the next refresh;
- negative Currency values. Versions up to 0.8.2 could drop their minus sign in a table for which the import report says « Indexes, field rules, default values, captions and lookup lists are not read »: see [Databases imported with 0.8.2 or earlier](#databases-imported-with-082-or-earlier);
- the queries (kept as SQL text when BaseCraft's SQL does not read them, and listed in the report);
- the forms, reports, macros and VBA modules (the VBA source is converted to Python where it can be; what cannot be converted is marked with a TODO);
- the theme fonts and colours of the file.

The file is never changed, and nothing of the database runs during the import.

## Password-protected files

A protected `.accdb` asks for its password; BaseCraft decrypts the file in memory with it and never stores it (it is not kept in the base, the import report or the export folder). A protected `.mdb` (Access 2003 and earlier) keeps its password in the file header and does not encrypt the data: BaseCraft still asks for it, as Access does. A VBA project protected by its own password is imported without its code, and the report says so.

## Limits

- A file saved in the **Access 97 format** gives no keys, indexes or field properties with File only. Use a PC with Microsoft Access, or an export folder kept (Keep the export folder) from an import made on such a PC.
- A compiled file (`.accde`, `.mde`) holds no VBA source: the code is not imported, and the report says so.
- Linked tables of the Access file are not imported as data: they are relinked to their source when it is another Access file, and listed in the report otherwise.
- Attachment, multi-value, OLE and binary fields are left out, and the report names them. Values that do not fit their field are left empty and counted.
- Some form and report properties have no BaseCraft equivalent; each one that is not carried over is listed in the import report, with the reason.

The report appears at the end of each import and can be saved as a text file.

## Databases imported with 0.8.2 or earlier

These versions could copy wrong values from Access, with no warning: in calculated fields, in empty fields of records older than the field, and in some negative Currency values (see above). Updating BaseCraft does not correct values already imported.

1. Keep your current `.basecraft` file. A new import starts from the Access file: what you entered or changed in BaseCraft since then is not in it.
2. Import the Access file again into a new, separate database.
3. Compare the two, and correct the wrong values in your current database. If you changed nothing since the first import, use the new one instead.
