# Reports: what behaves as in Microsoft Access

This page lists the report features that follow Microsoft Access closely. Everything here prints the same way in Print Preview, in the PDF export, on paper and in a web browser.

## Control names in expressions

An expression of a text box may name a control of the report, in any section, by its name: `=[txtGrandTotal]`, `=[Amount]/[txtGrandTotal]` (a share of the total), a control of the same section, of a group footer, of the report header, a control that names another control (a chain), `[Reports]![This report]![txtX]`. A control wins over a field of the same name.

- A control of the Report Header or Footer, or of a group, is read for the whole report or for the group the record belongs to; the Detail's controls for the record being printed.
- In the Report Header and the Report Footer, a field is the first and the last record's.
- A circular reference (a control that reads itself, or a circle of controls) prints `#Type!`.
- A control of the Page Header or Page Footer cannot be read from another section (it prints `#Error`).
- Only value controls can be named (text box, combo box, list box, check box, option group, option button, toggle button): a label named like a field does not hide the field.

## Running Sum

Property sheet › Data › Running Sum on a text box: `No`, `Over Group` (restarts with each group around the section: in the Detail, with each innermost group that has a header or footer; a group header's or footer's with the group above it) or `Over All` (the whole report). A Null adds 0 and the sum so far prints. Every record counts, shown or not (a hidden Detail, a cancelled section). `=1` with `Over All` or `Over Group` numbers the records or the groups. A control that reads another control reads its running value.

## Hide Duplicates

Property sheet › Format › Hide Duplicates: the text box prints nothing when its value is the one of the previous record in the same section (a new page does not print it again). It starts again at each change of group, and it works in group headers and footers too.

## Report properties

| Property | Effect |
|---|---|
| Filter, Filter On Load | the condition the report opens with when Filter On Load is Yes. A Where Condition given to OpenReport replaces it, as in Access |
| Order By, Order By On Load | the sort inside the groups, after the grouping levels |
| Page Header, Page Footer | `All Pages`, `Not with Rpt Hdr`, `Not with Rpt Ftr`, `Not with Rpt Hdr/Ftr` |
| Grp Keep Together | `Per Column` or `Per Page` (several columns) |
| New Row Or Col (Detail, group header and footer) | a break to the next column (Down, then Across) or row (Across, then Down) before and / or after the section |

Date Grouping is not offered: it only changes how a group on a week of a date is cut, and groups on parts of a date do not exist yet.

## Events

On Page (once a page is complete, after its sections' On Format and On Print), On Retreat (a section formatted again, before its On Format: Keep Together, a group measured before it is placed) and On Error (the report cannot be opened: the code receives the error number as `DataErr` and may set `Response` to 0 for no message; the report does not open). Macros and Python run them like On Format.

## OpenReport with a condition that names no field

The report does not open: the macro or the Python code fails with a message that names the field and the condition (Access asks for a value of that name instead; cancelling fails the action).

## Imported Access reports

Running Sum, Hide Duplicates, Page Header / Footer, New Row Or Col, Grp Keep Together, Filter / Filter On Load, Order By On Load and the three events are carried over, and written back by File › Save As › Access Database.
