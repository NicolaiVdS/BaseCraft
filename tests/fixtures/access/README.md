# Access test files (C2, gate G1)

Real Access files, made by the owner in Microsoft Access 365 on Windows (region French), committed as small binaries
(`*.accdb` and `*.mdb` are `binary` in `.gitattributes`). CI never needs Access. Never regenerate them with a script: a
generated file would prove nothing about what Access itself writes.

`expected.ts` holds the values these files must give back, as Access shows them on screen (region French). Its values were
first derived from the files by BaseCraft's team; the owner confirms them on Access's screens (G1) before the manual
validation, and every `// TO CONFIRM` there is replaced by what Access shows.

## Files

- `Ventes.accdb` (Access 2007-2016 format):
  - `Clients`: `N°` AutoNumber (primary key), `Nom` Short Text 50, `Ville` Short Text 50, `Inscrit` Date/Time, `Actif` Yes/No,
    `Remarque` Long Text, `Photo` Attachment. Rows:
    1 Dupont, Lyon, 15/01/2024, Yes, "Client historique";
    2 Martin, LYON, 03/06/2024 14:30:00, Yes, empty;
    3 Durand, Paris, 30/09/2025, No, empty;
    4 Éric, Lyôn, empty, Yes, "Accent".
    A photo attached to Dupont.
  - `Commandes`: `N°` AutoNumber (primary key), `Client` Number Long Integer, `Montant` Currency, `Le` Date/Time,
    `Quantité` Number Integer, `Remise` Number Single, `Poids` Number Double, `Taux` Number Decimal (precision 10, scale 2),
    `Lot` Number Byte. Rows (Client, Montant, Le, Quantité, Remise, Poids, Taux, Lot):
    (1, 10,10, 01/10/2026, 1, 0, 1,5, 19,60, 1);
    (1, 0,10, 05/10/2026, 2, 0, 0,25, 5,50, 1);
    (2, 0,20, 21/10/2026 09:15:00, 1, 0,1, 2, 19,60, 2);
    (3, 99,99, 30/09/2026, 3, 0,25, 12,125, 20,00, 3);
    (2, 0,10, 21/10/2026, 1, 0, 0, 0,00, 255).
  - `Divers`: `Avant1900` Date/Time = 14/07/1789; `Heure` Date/Time = 08:30:00 (time only).
  - Saved query `QTotaux` (Totals): `Client` Group By, `Montant` Sum (`Total`), `N°` Count (`Nb`).
- `Ventes.mdb`: `Ventes.accdb` with `Photo` deleted, saved as Access 2002-2003 (`.mdb` cannot hold attachments).
- `Ventes-mdp.accdb`: a copy of `Ventes.accdb` encrypted with the database password `Recette-C2!`
  (File > Info > Encrypt with Password, opened exclusively, default encryption).
- `Ventes-mdp.mdb`: a copy of `Ventes.mdb` with the database password `Recette-C2!`.
- `Ventes-modifie.accdb`: a copy of `Ventes.accdb` where Durand's `Ville` is "Marseille" and a sixth order
  (3, 5,00, 27/10/2026, 1, 0, 1, 19,60, 1) is added.
- Each file Compacted and Repaired before it is committed.
- `Ventes-complet.accdb` (batch E2; untracked until the owner commits it, the tests on it are skipped while it is absent): the same
  `Clients`, `Commandes` and `Divers` tables with the structure the import must carry, described here from what its export shows.
  - `Clients`: primary key `N°` (AutoNumber); `Actif` Yes/No with default `No` (Format `Yes/No`); no rule, caption or required field.
  - `Commandes`: primary key `N°`; `Client` required, with a lookup (combo box on `SELECT [N°], Nom FROM Clients;`, bound column 1,
    2 columns, column width 0, 16 rows, limited to the list); `Montant` caption `Montant TTC`, default `0`, Format
    `#,##0.00 €;-#,##0.00 €`; `Quantité` default `1`, validation rule `>0`, validation text `La quantité doit être positive`; the
    numeric fields `Remise`, `Poids`, `Taux` and `Lot` default `0`; a unique two-field index `Idx` on `Client` then `Le`
    (both ascending); a relationship `ClientsCommandes` from `Clients.N°` to `Commandes.Client` with cascade delete.
  - `Divers`: no key and no index.
  - Saved query `QParVille` (parameter `[Quelle ville ?]`) and `QTotaux`; form `FClients`, report `ECommandes` (two group levels, `Client` then `Lot`, each with a header and a footer), macro `MOuvrirEtat`, module
    `ModOutils` (the form holds no embedded macro).
- `Ventes-complet.export/`: the output of `resources/access-export.ps1` for `Ventes-complet.accdb` (`manifest.json`, `structure.json`,
  `queries/`, `forms/`, `reports/`, `macros/`, `modules/`). Committed so that tests and the "Use an export folder…" choice need no Access;
  regenerate it with the script whenever `Ventes-complet.accdb` changes (the manifest's `source` must stay `Ventes-complet.accdb`).
  Exception (VBA to Python tests): `modules/2.txt` (`ModVentes`, a standard module), `modules/3.txt` (`Panier`, a class module as Access
  exports it: `Attribute VB_...` lines, no `VERSION` header) and the code of `FClients` in `forms/1.txt` were written by hand for the converter
  tests; they are not in `Ventes-complet.accdb`, so regenerating the export drops them. Expected TODOs: `ModVentes` 5, `FClients` code 2, the others 0.
- Stage E acceptance (`tests/e2e/recette-e.access.spec.ts`, `recette-e-folder.spec.ts`): File > Open on a temp copy of `Ventes-complet.accdb`
  makes `Ventes-complet.basecraft` beside it (numbered when taken) and imports everything with one confirmation; the front-end case builds
  an Access file with `tests/helpers/make-access-front-end.ps1 -NoLocal` (linked tables only) at run time.

## What to record from Access into `expected.ts`

As shown on screen (region French):

- the `Clients` and `Commandes` datasheets (every value, in order);
- `QTotaux`'s datasheet for `Ventes.accdb` and for `Ventes-modifie.accdb`;
- the `Clients` datasheet filtered with Text Filters > Equals "Lyon";
- `Commandes` sorted by `Montant` descending (the `N°` order);
- the Field Size of `Nom` and `Ville`.

## Differences from the recipe (as delivered, 2026-10-28)

The recipe above is what the owner followed. The delivered files differ from it in the points below. **The files, and
`expected.ts` (which follows them), are authoritative**; `expected.ts` stays a draft until the owner confirms it on Access's
screens (G1). The files are not "fixed" to match the recipe.

- Dupont's `Remarque` holds a leading space: `" Client historique"` (the recipe has none).
- `Divers.Heure` is 09:30:00, not 08:30:00.
- The `QTotaux` columns are named `SommeDeMontant` and `CompteDeN°` (Access's defaults), not `Total` and `Nb`.
- `Taux` reads as precision 18, scale 2, not precision 10 (the owner may have left the default precision, or mdb-reader
  reports it differently).
- `Ventes-mdp.accdb` has no `Photo` column (the recipe keeps it). `Ventes-modifie.accdb` has it.
- Jet 4 (`.mdb`) passwords are not enforced by mdb-reader: `Ventes-mdp.mdb` has the password `Recette-C2!` set
  (`getPassword()` returns it) but opens with no password or a wrong one, since a Jet 4 password lives in the header and
  does not encrypt the data. BaseCraft therefore compares `getPassword()` with the password supplied, and treats a mismatch
  as "password needed". Only `Ventes-mdp.accdb` is really encrypted (mdb-reader throws "Wrong password").

## Split application (back-end migration)

No split pair is committed. `src/main/import/access-backend.test.ts` uses `Ventes*.accdb` / `Ventes.mdb` as back-ends and a reader that
answers for the front-end's linked tables; the same file covers the relationship, keys and indexes with `Ventes-complet.accdb` when it is present.
`tests/e2e/recette-split-import.access.spec.ts` makes the front-end at test time with `tests/helpers/make-access-front-end.ps1` (Access driven
hidden, Visible = false) from a copy of the back-end in a temporary folder; nothing generated is kept or committed.
