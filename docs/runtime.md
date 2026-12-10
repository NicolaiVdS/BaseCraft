# Runtime files (`.basecraftr`)

A base saved with the extension `.basecraftr` opens in **runtime mode**: the people who use it run your forms, reports and macros, and cannot change the design. It is the equivalent of an Access `.accdr` file. It is the same file format as `.basecraft` (an ordinary SQLite database), and BaseCraft is the only thing your users install.

## Make one

1. Prepare the base in BaseCraft. In File › Options › Current Database, set the application title and the form shown at opening (Display Form), and clear Display Navigation Pane if users should stay in your forms. A macro named `AutoExec` runs at each opening.
2. Check it: tick Open in run mode, close the base and open it again.
3. Choose File › **Save for runtime (.basecraftr)** (also on the Save As page). BaseCraft writes a checked copy of the base and keeps your own `.basecraft` open. Keep the `.basecraft` file: it is the one you design in.
4. Give the `.basecraftr` file to your users. A double-click opens it in BaseCraft in runtime mode.

In Access you rename `.accdb` to `.accdr`. BaseCraft does not rename: it writes a new file with a consistent copy of the data, so your design file is never the one you distribute. Renaming a `.basecraft` file by hand to `.basecraftr` also works, but the copy made by Save for runtime is the supported way.

## What runtime mode hides or refuses

- No Design view and no design tools: the ribbon is the simplified one, and the application refuses every design request, not only hides the buttons.
- No Access import and no other foreign format in File › Open (Access, Excel, text, SQLite files are not offered).
- Run mode is always on, and Shift at opening does not bypass the startup options.
- The format of the file is never upgraded: a `.basecraftr` file that needs an upgrade is refused. Open the `.basecraft` once in the new version, then save it for runtime again.

Data entry, queries, forms, reports, macros, Python modules and printing work as in the full application.

## Limits

Runtime mode prevents design changes. It does not protect the data: the file stays an ordinary SQLite database, and unless the base hides it, the Navigation Pane lists every object. Macros and action queries need Enable Content once per user (or a trusted folder).

## Several users

Split the base with Split Database, put the data file and the front-end on a share, and save the front-end for runtime. BaseCraft opens a `.basecraftr` front-end from a share through a local copy, copied again when the original changes: replace the front-end on the share and each workstation takes the new version at its next opening.

## Security model

Runtime mode is a per-file mode enforced by the application: for a `.basecraftr` base, BaseCraft hides the design tools and its main process refuses every design call (such a call fails with `bc:runtimeBase`). It is not data protection: the file is an ordinary SQLite database that anyone can open with other tools, and a user can rename it to `.basecraft` to design it. Use it to keep users from changing the design by accident, not to keep them from reading or copying the data.

A `.basecraftr` base never triggers the notice of a new version (nothing is asked and nothing is checked while one is open); see the README.
