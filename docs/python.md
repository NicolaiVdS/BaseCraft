# Python in BaseCraft

BaseCraft can run Python code, in place of the VBA you would write in Access. It gives you **modules** (files of Python functions), the **Immediate window** to try code on the spot, two ready-made dialogs (`msgbox` and `inputbox`), and Python that **reacts to events** and works on your **forms, reports and data** (see *Python in your application* below).

Python runs entirely inside BaseCraft. Nothing needs to be installed on your computer, and it works offline.

## Modules

A module is a named piece of Python code saved in your database, like a macro or a form.

1. Click **Create** › **Module**. An editor opens with a new module, `Module1`.
2. Type your code.
3. Press **Ctrl+S** and give the module a name. It now appears in the Navigation Pane under *Modules*. Double-click it to reopen it.

```python
def double(x):
    return x * 2
```

Things to know:

- **Names.** A module name is a valid Python name: letters, digits and `_`, not starting with a digit, and not a Python keyword (`class`, `if`...). BaseCraft tells you when the name is not accepted.
- **Modules can use each other.** If you saved a module called `Outils`, another module writes `import Outils` and calls `Outils.double(3)`.
- **Saving restarts the state of every module.** Variables a module held are forgotten each time you save any module, so a module never works from stale code. The variables you created in the Immediate window stay; after a save, names brought in with `from module import name` keep the old version until you import them again.
- **A standard Python name cannot be used.** A module called `math`, `random` or `json` is saved, but `import math` still gives you Python's own `math`, never yours. Choose another name.
- **A mistake in the code still saves.** If the code has a syntax error, the module is saved anyway and a bar under the editor shows the line and the message. Fix it and save again.
- If Python is not available at the moment you save, the module is saved too; its list of functions is simply not refreshed until the next save.

### The module editor

- **Run (F5).** The ribbon's green arrow, or F5, saves the module and runs the procedure the caret is in, asking for nothing when it needs no argument. With the caret outside a procedure, or in one that needs arguments, a list offers the module's procedures that can be run without any (as Access's list of macros). What a procedure returns is written in the Immediate window. **Stop** (ribbon) ends a run, like Ctrl+Break.
- **An error stops at its line.** The line is marked and the bar under the editor tells the error with the value of the simple variables (numbers, text, dates) at that line: `ZeroDivisionError: division by zero (Variables: n = 3)`. An error in another module opens the usual box with **Debug**.
- **The list of procedures** above the text shows the procedure the caret is in; choosing one goes to it.
- **Compile** (ribbon) checks the syntax of every module, the open one as you typed it, and lists the errors with their module and line; **Go to the first error** opens it.
- **Find in All Modules** (ribbon) lists the lines that hold a text in every module, a click opens the module there. The search matches case by default (**Match case**), with **Whole word** as a choice. **Replace All** asks first how many replacements in how many modules, writes the modules that are not open in an editor, names the ones that are (save and close them, then replace again) and the ones that could not be saved, and offers **Undo Replace All** for all of them together.
- Completion offers the API's names (`forms`, `docmd`, `db`...), your forms, reports, tables and queries by name, and Python's own names.
- Breakpoints and step-by-step execution are not there: Python runs in a worker that has no stop-at-a-line hook the editor could drive. Use `print()` (written in the Immediate window) and the variables shown with an error.

## The Immediate window

Press **Ctrl+G** (or **Create** › **Python Editor**) to open the Immediate window at the bottom of the screen. Press Ctrl+G again to hide it; its content is kept.

| You type | What happens |
|---|---|
| `?2+2` | Prints the value of the expression: `4` |
| `x = 5` | Runs the statement. `x` stays available for the next lines. |
| `import Outils` then `?Outils.double(21)` | Uses your modules: prints `42` |
| `?1/0` | Prints the error, here `ZeroDivisionError` |

Press the **Up** and **Down** arrows to bring back the lines you typed before.

The first line you run in a session takes a moment, while Python starts. The input is greyed out until it is ready.

If the Ctrl+G shortcut does nothing, the database's *Use Access special keys* option is off; use **Create** › **Python Editor** instead.

## Message boxes and input boxes

```python
answer = msgbox("Delete this?", "yes_no")
name = inputbox("Your name?")
```

`msgbox(prompt, buttons="ok", title="BaseCraft", icon=None, default=None)` shows a message and returns what the user clicked, as a word. `default` is the number of the button (1 = the first from the left) that has the focus when the box opens, so Enter chooses it: `msgbox("Delete?", "yes_no", default=2)` opens on No.

| `buttons` | Buttons shown | Possible answers |
|---|---|---|
| `"ok"` | OK | `ok` |
| `"ok_cancel"` | OK, Cancel | `ok`, `cancel` |
| `"yes_no"` | Yes, No | `yes`, `no` |
| `"yes_no_cancel"` | Yes, No, Cancel | `yes`, `no`, `cancel` |
| `"retry_cancel"` | Retry, Cancel | `retry`, `cancel` |
| `"abort_retry_ignore"` | Abort, Retry, Ignore | `abort`, `retry`, `ignore` |

`icon` can be `None` (default), `"critical"`, `"warning"`, `"question"` or `"information"`.

If the user closes the box without clicking a button (Escape or the close button), the answer is the same as clicking **Cancel** when there is one, otherwise **OK**, otherwise **No**; for Abort/Retry/Ignore it is `abort`.

`inputbox(prompt, title="BaseCraft", default="")` asks for a text and returns it, or `None` if the user cancels.

## Stopping a program: Ctrl+Break

If a program runs too long (`while True: pass`), the window is greyed out after two seconds and an **Interrupt** button appears. Click it or press **Ctrl+Break** (Ctrl+Pause on most keyboards): Python stops with `KeyboardInterrupt`.

While Python runs, the other keyboard shortcuts (Ctrl+S, F11...) do nothing. If Python still does not stop two seconds after the interruption, BaseCraft restarts it and tells you: the state held by your modules is then lost, your saved modules are not.

## Packages: numpy and pandas, offline

`numpy` and `pandas` (with their own requirements) come with BaseCraft; just `import numpy` or `import pandas`. They load the first time you import them and need no internet connection. No other package is available, and nothing can be installed.

## Python in your application

### Events: `=function(args)`

In the Property Sheet (Event tab), type a call instead of a macro name:

```
=remise([Prix]; [Client])
```

The name is a function exported by one of your modules (the module name is not needed). The arguments are ordinary BaseCraft expressions, evaluated when the event fires: `[Field]`, `[Forms]![F]![Control]`, `[TempVars]!x`, constants. In a French BaseCraft the separator is `;`; the call is stored the same way in every language.

You can also click **...** next to the event. On an empty event BaseCraft first asks **Choose Builder**: *Macro Builder* or *Function Builder*. The Function Builder lists every function of your modules as `Module.function(parameters)`; OK writes the call for you.

Things to know:

- The function's return value is ignored. An event that can be cancelled (Before Update, On Open...) is cancelled when the Python code fails, as for a failing macro, or when it calls `docmd.cancel_event()`.
- A name that is also a built-in expression function (`Left`, `Sum`...) is refused in the Property Sheet. Two modules exporting the same name are both saved; the module editor shows a warning, and the event reports the ambiguity when it fires.
- Like macros, Python events do nothing while content is disabled; the security bar comes back.
- Events that call each other (On Current moving the record, which fires On Current...) stop at the same depth limit as macros, with the same message.
- The **RunCode** macro action runs the same call (`FunctionName`: `remise([Prix])`, with or without the `=`). It needs enabled content.

### Typing and events

BaseCraft runs the events of a form as Access does: one procedure at a time, in the order they are raised, whatever the code does.

- **Order.** A key typed in a text box raises On Key Down (the key), then On Dirty (the record's first change; on a new record Before Insert comes before it), then On Change. A handler that is slower than the typist never overlaps the next one: each runs after the one before has ended, with its own `event` and `me`, and what it writes (a control, `tempvars`) is seen by the next. `docmd.cancel_event()` cancels the event whose code calls it, never another one that happens to be running.
- **One queue, as in Access.** Everything the user does while event code runs waits, and is played in the order it was made once the code has ended: keys, shortcuts (Ctrl+S, Ctrl+A), text that comes without a key (an emoji, a dead key, a paste), clicks (a control, New, Next, a button, a ribbon command, the close cross of a tab). Each goes after the events the one before raised, and acts on what is then there: a key on the control that has the focus, a click on the control it was made on. Nothing acts on a half-typed value. A barcode reader that types 13 digits 5 ms apart and then Enter fills the box whole, whatever the handlers take (a few milliseconds or half a second), and the Enter goes where the focus is by then. A handler that moves the focus (`me.Next.set_focus()`) sends what is made after it to the new control. A handler that writes the box itself (`me.Code.text = me.Code.text.upper()`) is followed by the next key, on what it wrote. A save, a move or a command the user asked for also makes what follows wait until it is done and the focus it gives back is given.
- **`.text`.** `me.Control.text` is the text the box holds now. In On Change it is the text as it was at that change, even when the user types faster than the handler runs (`.value` is the value of the record being typed; for a text box the two agree). Setting it puts that text in the box, as typed (`me.Code.text = me.Code.text.upper()`).
- **Message boxes and dialogs.** A box a handler opens takes the keys typed while it is open, as in Access. The keys typed before it opened wait for it to close.
- **A handler that does not end.** After 2 seconds the window darkens and says why; **Ctrl+Break** (or **Interrupt**) stops the call, its error box appears, and the keys typed meanwhile go on after it.
- **Not held.** What is made in a message box, a dialog or on the veil (the user answers it), Ctrl+Break, a key of an IME composition (the browser cannot hold it), Ctrl+V's key (its paste is held), the mouse wheel, and closing the application itself. A handler for On Key Press, or for the form's On Key Down with Key Preview, runs before the key acts and can swallow or change it (see the table below); a control's On Key Down alone runs once the key has acted, so that the typing queue stays in order, and cannot swallow it (swallow with On Key Press). When a handler never ends, **Ctrl+Break** or the veil's button stops it and what waits is then played.
- **Cancelling.** Before Update (the control's or the form's), Before Insert, On Dirty, On Delete, Before Del Confirm, On Exit and On Open can be cancelled by `docmd.cancel_event()` (or by an error in their code). A record that a Before Update cancelled is never saved, whichever way saves it: Shift+Enter, the Save button, a move to another record, a macro or `docmd.save_record()` (which then raises an error), the form being closed, in a form, Continuous Forms, a datasheet or a subform. A save or a move that the user asks for while a control's update events are running waits for them, and what they decided stands.

### `me`

Inside a function run by an event, `me` is the form (or report) that fired it:

```python
def verifier():
    if me.Montant.value < 0:
        msgbox("Negative amount")
        docmd.cancel_event()
```

`me.Control.value` reads or writes a control; `me.name` is the form's name. Outside an event, `me` raises an error: use `forms["Name"]` instead.

### `event`

A few events give their code more than `cancel_event()`, as Access gives its event procedures arguments. `event` holds them while the function runs:

| Event | `event.` | |
|---|---|---|
| On Not In List (combo box) | `new_data`, `response` | The text typed. Set `response`: `0` no message (the focus stays in the combo box), `1` Access's message (the default), `2` the text was added to the list: the list is read again and the text taken. |
| Before Del Confirm (form) | `response` | `0` deletes without asking, `1` asks (the default). `docmd.cancel_event()` keeps the record. |
| On Error (report) | `data_err`, `response` | The error number (2465: a Where Condition names no field). The report does not open; set `response` to `0` for no message, `1` shows it (the default). |
| After Del Confirm (form) | `status` | `0` deleted, `1` cancelled by code, `2` cancelled by the user. |
| On Key Down, On Key Up (control, or the form with Key Preview) | `key_code`, `shift` | The key, as Windows numbers it (Enter 13, Esc 27, A 65), and `shift`: 1 Shift + 2 Ctrl + 4 Alt. Set `key_code = 0` in the form's On Key Down (Key Preview) or in the On Key Down of a control that also has an On Key Press: the key does nothing (and has no On Key Press). Alone on a control, On Key Down runs after the key has acted. |
| On Key Press (control, or the form with Key Preview) | `key_ascii` | The character typed (Enter 13, Esc 27, Backspace 8, Tab 9). Set `key_ascii = 0` to swallow it, or another code to type that character. |
| On Mouse Down, Up, Move (control or form) | `button`, `shift`, `x`, `y` | `button`: 1 left, 2 right, 4 middle; `x` and `y` in twips from the control's top left corner. A slow On Mouse Move never piles up: only the latest position waits. |
| On Mouse Wheel (form) | `page`, `count` | `page`: 1 with Shift; `count`: 1 up, -1 down. |
| On Apply Filter (form) | `apply_type` | `1` a filter is applied, `0` all the records are shown. `docmd.cancel_event()` keeps the form as it is. |
| On Timer, On Resize, On Activate, On Deactivate, On Undo, On Unload (form) | | No argument. On Unload and On Undo can be cancelled with `docmd.cancel_event()` (the form stays open, the undo is not done). |

```python
def Ville_NotInList():
    if msgbox(f"Add {event.new_data}?", buttons="yes_no") == "yes":
        db.open_recordset("Villes").add({"Nom": event.new_data})
        event.response = 2
    else:
        event.response = 0
```

The form's own properties for these events are `me.timer_interval` (milliseconds, 0 for no timer), `me.key_preview` (the form sees the keys first) and `me.recordset_type` (read only). On Timer never runs inside another event nor while a box is open; a tick that finds its own previous one still running is dropped; it goes on while the form's tab is hidden and stops when the form closes. The order of the events of a form is Access's: Open, Load, Resize, Activate, Current; Unload, Deactivate, Close; and for a key On Key Down, On Key Press, Before Insert, On Dirty, On Change, On Key Up.

Reading a name the event does not give, or setting one it does not let you set, raises `AttributeError`. VBA converted at import reads and sets them the same way (`NewData` becomes `event.new_data`, `Response = acDataErrAdded` becomes `event.response = 2`).

Other events, as in Access: On Dirty (form) runs at the first change of a record, and when cancelled the change is undone; a form's own On Got Focus runs only when none of its controls can take the focus; a report's On Load runs when its preview opens (not when it is printed or exported); Before Del Confirm and After Del Confirm do not run when the option *Record changes* (under Confirm) is off.

### Object reference

```python run
print(len(forms), len(reports), "Clients" in forms)
for f in forms:
    print(f.name)
```

Names of forms, reports and controls are used as stored and are not case-sensitive. `forms.Clients` works for names that are valid Python names and not a member of the object; otherwise write `forms["Nom client"]`.

| In Python | What it does |
|---|---|
| `forms["F"]`, `forms.F`, `forms[0]`, `"F" in forms`, `len(forms)`, `for f in forms`, `forms.names()` | The forms that are open, as Access's `Forms`: by name or by number (0 first, in the order they were opened), `in` and `len`, and iteration that gives the form objects (`for f in forms: print(f.name)`). A form that is not open raises `KeyError` (a number past the end, `IndexError`). |
| `form.name` | The form's name. |
| `form["C"].value`, `form.C.value` | Reads or writes a control's value. |
| `ctl.visible`, `enabled`, `locked`, `caption`, `fore_color`, `back_color`, `left`, `top`, `width`, `height` | Reads or writes the property of a control. |
| `form.requery(control=None)`, `go_to_record(record="next", offset=1)`, `go_to_control(name)`, `save_record()`, `undo_record()`, `delete_record()`, `refresh_record()`, `apply_filter(where)`, `show_all_records()` | The form's actions. `delete_record()` asks for confirmation as the user gets it. |
| `reports["R"]`, `reports.R`, `reports[0]`, `"R" in reports`, `len(reports)`, `for r in reports`, `rpt["C"].value` | The reports that are open, a collection as `forms`; reads a control's value. |
| `rpt["C"].visible = ...`, `rpt["C"].value = ...`, `rpt.section.visible = ...`, `rpt.section.height = ...` | In a report's On Format, On Print and On Retreat events only. |
| `me` | The form or report that fired the running event. |
| `screen.active_form`, `screen.active_control` | The active form and control (`None` when there is none). |
| `docmd.<action>(...)` | Runs a macro action (below). |
| `docmd.cancel_event()` | Cancels the event being handled (when it can be cancelled). |
| `docmd.run_macro("M")` | Runs a saved macro. |
| `tempvars["x"]`, `tempvars["x"] = v`, `del tempvars["x"]`, `"x" in tempvars`, `len(tempvars)`, `keys()`, `items()`, `clear()` | Temporary variables, shared with macros. An absent variable is `None`. |
| `eval_expr("[TempVars]![n] & \"x\"")` | Evaluates a BaseCraft expression as a macro would and returns the value. |
| `eval_cond("[TempVars]![n] > 3")` | Evaluates an expression as a macro's `If` condition: `True` only when the macro would take the branch (Null and `False` give `False`). |
| `eval_text("[TempVars]![n]")` | Evaluates an expression and converts it to text as a macro argument is (Null gives `""`, numbers use the regional format). |
| `app.current_project.name`, `app.quit()` | The open database's name; quits BaseCraft. |
| `db.open_recordset(source, params=None)`, `db.execute(sql, params=None)` | Data (below). |

Values go both ways as Python values: text, numbers, `True`/`False`, `None` (empty) and `datetime.datetime` for dates (a `datetime.date` is stored at midnight; numpy numbers are converted).

### Form, control and recordset members for converted VBA

The code the VBA converter writes uses these; they work in any function.

| In Python | What it does |
|---|---|
| `form.record_source`, `filter`, `filter_on`, `order_by`, `order_by_on`, `caption`, `data_entry`, `dirty`, `bookmark` (also `me.<name> = v`) | Reads or sets the form's property. Setting `record_source` (a table, a query or SQL; empty for none), `order_by` (`"Name DESC, [Id]"`) or `filter` + `filter_on = True` reads the records again. `data_entry = True` shows only the records added since (a new record first), `False` shows them all. `dirty = False` saves the record. `bookmark = rs.bookmark` moves the form to that record. `caption` is kept for reading back; the tab still shows the form's name. |
| `form.new_record`, `form.open_args`, `form.name` | Read-only. `open_args` is always `None`: BaseCraft's OpenForm has no OpenArgs. |
| `form.recordset` | The form's records (with its sort, filter and Where Condition) as a recordset that starts on the form's current record and is tied to the form, as `Me.Recordset` in Access: `move_first/last/next/previous`, `find_first` and `bookmark = ...` move the form. Walking it with `for row in rs` only reads. Past the last (or before the first) record the form stays on it. |
| `form.recordset_clone` (also `form.record_clone`) | The same records, starting on the form's current record, but independent: moving it does not move the form. |
| `form.parent` (`me.parent`) | The form that shows this one in a subform control, as `Me.Parent` in Access: `me.parent.Total.requery()`, `me.parent.Name.value`. In the procedures of a form shown in a subform control, `me` is that subform (the one of the record on screen), and `screen.active_form` is the form that holds it. A form that is in no subform control raises an error. Read-only. |
| `form.MyProc(args)` (`me.parent.MyProc()`, `forms.F.MyProc(1)`) | Runs the procedure `MyProc` of that form's own module (`Form_F`) and gives its result, as `Me.Parent.MyProc` or `Forms!F.MyProc` in Access. In that procedure `me` is that form, not the form whose event is running. The form must be open, and the name must not be one of the form's own members (`requery`, `filter`...). |
| a control named like a form member (`caption`, `filter`, `dirty`, `bookmark`, `record_source`, `recordset`...) | Reach it as `forms.F["caption"]` or `me["caption"]`: the attribute is the form's property. |
| `form.refresh()` | Shows the changes others made to the current record. |
| `ctl.requery()`, `ctl.set_focus()` | A control's actions. |
| `combo.row_source`, `list_count`, `list_index` | A combo or list box's rows source (read/write), number of rows and the row of its value (`list_index = n` picks that row; `-1` none). `list_count` is read-only. |
| `combo.column(n, row=None)` | Column `n` (0 = the first, hidden ones included) of the selected row, or of row `row`; `None` when there is no such row. |
| `subform_ctl.form` | The form a subform control shows: `me.Lines.form.Qty.value`, `forms.F.Lines.form.requery()`. As in Access, a subform is loaded before the form that holds it: that form's On Load and first On Current find it there, its own On Open, On Load and first On Current done. Not that form's On Open, which runs before the form shows: the subform is not there yet (an error says so). |
| `rs.find_first(criteria)`, `find_next`, `find_previous`, `find_last`, `rs.no_match`, `rs.bookmark` | Moves to the first, next, previous or last record for which a filter expression such as `[Id] = 2` is true; `no_match` is `True` when there is none (the cursor then stays). `bookmark` identifies the current record and can be set back. |

Setting a name that is not a form property (`forms.F.foo = 1`) raises an error; it never creates an attribute. Writing the value of a control that is calculated (its source is an expression) or a label says so, and writing a field the form cannot change says why (a calculated field, an AutoNumber, read-only records).

### `docmd`: macro actions

`docmd.open_form("F", where_condition="[Id] = 3")` runs the macro action OpenForm. The action name is written in snake case (`open_form`, `run_sql`, `go_to_record`, `set_warnings`); `close` stands for CloseWindow. Keyword arguments use the action's argument names the same way (`where_condition`); positional arguments follow the order of the macro builder. A required argument left out raises `TypeError`; a value that is not allowed raises an error naming the argument.

An argument that must be one of a few words (`view=`, `data_mode=`, the `record` of `go_to_record`...) is checked in one place: a word that is not one of them is an error that lists the known ones (`Invalid argument (go_to_record(record): nxet). The known values are: previous, next, first, last, go_to, new.`), never a silent default.

The same rules as a macro apply, including `docmd.set_warnings(False)`, which lasts for the Python call that made it.

A few actions have a Python equivalent and are refused with a message that names it: `SetValue` (a control's `.value`), `SetTempVar` and `RemoveTempVar` (`tempvars`), `RunMacro` (`docmd.run_macro()`), `MessageBox` (`msgbox()`), `CancelEvent` (`docmd.cancel_event()`), and the macro-flow actions (`StopMacro`, `OnError`, `RunCode`...).

**Dialog forms.** `docmd.open_form("F", window_mode="dialog")` opens the form as a dialog and the calling function **waits** until the dialog is closed. The dialog's own buttons run their Python events normally, nested inside the waiting call. When the dialog closes, the caller carries on and can read what the dialog left, for example in `tempvars`.

### Recordsets: `db`

```python run
total = 0
for row in db.open_recordset("Commandes"):
    total += row["Montant"]
```

`db.open_recordset(source)` takes a table name, a saved query name, or SQL text starting with `SELECT`, `TRANSFORM` or `PARAMETERS` (then `params` supplies the parameters). Rows are read page by page, so large tables are fine.

| In Python | What it does |
|---|---|
| `for row in rs`, `len(rs)`, `rs.fields` | Walks the rows; `len(rs)` is the number of rows when the recordset was opened. |
| `row["Name"]`, `row.get("Name")`, `row.to_dict()` | Reads a row. |
| `row.update({"Name": value})`, `row.delete()` | Changes or deletes the row in the database. |
| `rs.add({"Name": value})` | Adds a record. |
| `rs.to_pandas()` | All rows as a `pandas.DataFrame`. pandas is loaded for you. |
| `rs.move_first()`, `move_last()`, `move_next()`, `move_previous()`, `rs.eof`, `rs.bof`, `rs.record_count`, `rs["Name"]` | A cursor as in Access DAO: the recordset starts on its first row; `eof` is true after the last one. Independent of the `for` loop. |
| `rs.edit()`, `rs.add_new()`, then `rs["Name"] = v` and `rs.update()` or `rs.cancel_update()`; `rs.delete()` | Changes the current row, or adds one, in the DAO way. Setting a field outside `edit()` / `add_new()` or moving with an edit open raises an error. After `delete()` the deleted record stays current until you move, as in DAO: `bof` and `eof` stay false, reading a field is error 3021 (a dynaset) or 3167 (a table, or a record another recordset deleted), `move_next()` goes to the record that followed and `move(n)` counts the one that followed as the first step. `eof` only comes from a move, never from the delete itself, so the usual loop `while not rs.eof: ... rs.delete(); rs.move_next()` deletes every record. A new row is added at the end and the cursor stays where it was. |
| `rs.find_first(criteria)`, `find_next`, `find_previous`, `find_last`, `rs.no_match` | As DAO's FindFirst, FindNext, FindPrevious and FindLast; the criteria is an Access criteria text. On a table recordset they work too (DAO refuses them there: use `seek`). |
| `rs.move(n)`, `rs.absolute_position` (settable), `rs.bookmark`, `rs.last_modified`, `rs.get_rows(n)` | `move(n)` goes `n` records from the current one (past an end: `eof` or `bof`). `absolute_position` counts from 0 (-1 at an end). `last_modified` is a bookmark of the record last added or updated; `add_new()` leaves the cursor where it was, as DAO: `rs.bookmark = rs.last_modified` goes to the new record. `get_rows(n)` gives the next `n` records as lists and leaves the cursor on the record after them (DAO's array is turned the other way: one list per record). |
| `rs.record_count`, `len(rs)` | The exact number of records, always. This differs from DAO, whose `RecordCount` of a query counts only the records reached (1 right after opening, all after `MoveLast`): scripts that loop over `range(rs.record_count)` and code that does `move_last()` first get the same number here. |
| `rs.type`, `db.open_recordset(source, params=None, type=None, filter=None, sort=None)` | `type` is `"table"` (the default for a table name), `"dynaset"` (a query, the default) , `"snapshot"` or `"forward_only"` (read-only; forward-only only moves forward); DAO's numbers 1, 2, 4 and 8 are accepted too. `filter` (`"[Qty] > 3"`) and `sort` (`"Name DESC, Id"`) give the recordset those records in that order. |
| `rs.filter = ...`, `rs.sort = ...`, then `rs2 = rs.open_recordset()` | As DAO: the new recordset has the filter and the sort, `rs` does not change. When `rs` was itself opened with a filter, the new filter narrows its records (both hold), as in DAO. |
| `rs.clone()` | Another recordset on the same records with a cursor of its own. |
| `rs.index = "PrimaryKey"`, `rs.seek("=", 4)` | On a table recordset: sets the order (the primary key, or one of the table's indexes) and `seek` goes to the first record whose index fields compare to the values as `=`, `>=`, `>`, `<=` or `<` says; `no_match` tells when there is none. |
| `rs.field_defs` | Each field's `name`, `type`, `dao_type` (DAO's `Field.Type`: 4 Long, 10 Text, 12 Memo...) and `size`. |
| `db.execute(sql, params=None, fail_on_error=True)`, `db.records_affected` | Runs an action query (INSERT, UPDATE, DELETE...) without confirmation and returns the number of records (also `db.records_affected`). By default one record that fails undoes the whole query; with `fail_on_error=False` the records that fail are skipped and the others written, as DAO without `dbFailOnError`. A SELECT raises an error; `CREATE`, `DROP` and `ALTER` are refused with a sentence (design tables in the table designer). `sql` can also be the name of a saved action query: `db.execute("PurgeOld", {"cutoff": d})` (the form a web application allows, which refuses SQL text; Publish for web converts SQL text to it). |
| `q = db.query_def("Name")`, `q.parameters["p"] = v`, `q.parameter_names`, `q.open_recordset()`, `q.execute()`, `q.records_affected` | A saved query and the values of its parameters, as `CurrentDb.QueryDefs("Name")` in Access: set the parameters (by name, with or without brackets, without regard to case), then open it. The same as `db.open_recordset("Name", {"p": v})`. A name that is no saved query raises its error when the recordset is opened. |

```python run
rs = db.open_recordset("Commandes")
while not rs.eof:
    rs.edit()
    rs["Montant"] = rs["Montant"] * 2
    rs.update()
    rs.move_next()
```

```python run
rs = db.open_recordset("SELECT * FROM Commandes ORDER BY Id")
rs.find_first("[Montant] >= 20")
if not rs.no_match:
    print(rs["Client"], rs.absolute_position)
    rs.find_next("[Montant] >= 20")
rs.move_last()
print(rs.record_count)
```

Writes follow the rules of the interface: a required field, a validation rule or a read-only query refuses the change with the same message, as a Python error (`BaseCraftError`), and nothing is half-written.

**Where a recordset still differs from DAO** (measured against Access on random scenarios of 30 operations; the final tables of the rest are identical):

- `record_count` is exact (see above), and `absolute_position` is -1 at an end and on an empty recordset, where DAO says -1 or 0 depending on the type.
- After a failed `find_*` DAO leaves the cursor wherever its search stopped (it depends on the type and the engine); BaseCraft leaves it where it was. Code reads `no_match`, then moves.
- A bookmark belongs to its recordset and its clones: another recordset (also one opened on the same table) refuses it with error 3159, as DAO. A few rare cursor states after several recordsets change the same table at once (a bookmark read on a record another recordset deleted, a one-record `move`) can still differ from DAO's; the final tables match.
- A dynaset keeps its records as DAO's keyset does (from the first write of the script on): a record that another write makes leave its criteria stays in it and reads and edits with its new values; one that comes to match, or is added elsewhere, is not seen. A `table` recordset follows its index live, as DAO's.
- Two short sequences (three of the eight scenarios of 400 whose final table differed; the other five are fixed above) that a program does not write and BaseCraft does not copy:
  - on an **empty** table recordset, `add_new()` / `update()` then `edit()` (or `delete()`) with no move: DAO acts on the record just added although `eof` is true; here `edit()` raises 3021 (`move_first()` first, as programs do).
  - `rs.bookmark = b` of a record deleted since (error 3167) on a table, then `move_previous()` when that record was the first, on a table recordset: DAO lands on the next record, here BOF (a dynaset behaves as DAO: the cursor is lost, `move_next()` gives EOF, `move_previous()` the last record).
- Records with an equal sort key come in the table's order; DAO's order among ties can differ (a `sort` on a non-unique field, add the key as a last field).

**A long loop is much faster in a transaction.** As in Access, a loop that changes many records (`edit()` / `update()`, `add_new()`, `delete()`, `db.execute(...)`) commits every record to the disk on its own, and that commit is most of the time of each turn. Put the loop between `db.begin_trans()` and `db.commit_trans()` (or in `with transaction():`) and the disk is written once, at the end: several times faster on 10,000 records (see Transactions). `update()` still means that the record is on the disk when no transaction is open.

**Deleting while looping.** Deleting rows with `row.delete()` inside the `for` loop is safe: the loop does not skip the rows that follow. Deleting with `db.execute("DELETE ...")` during the loop is not compensated, so the loop may skip rows. Collect first, or run the query after the loop.

### Transactions

```python run
with transaction():
    db.execute("INSERT INTO Archive (Client) VALUES ('x')")
    db.execute("DELETE FROM Commandes WHERE Id = 1")
```

`with transaction():` (or `db.begin_trans()` ... `db.commit_trans()` / `db.rollback()`) keeps the writes of several tables together: all of them, or none. It commits at the end of the block and rolls back when the block raises. Like DAO's default workspace:

- **Nested.** Up to 7 levels (measured in Access). `rollback()` undoes the innermost level only; an inner commit still goes with its outer level's rollback. A commit or rollback with no transaction begun is an error (Access 3034). An empty recordset has `bof` and `eof` both true and a move on it is error 3021 (as one more step past an end); `edit()` reads the current record again, and a row read before a write (by the script, a form it drives or a query) is read again.
- **The rules still apply.** Required fields, validation rules, keys, relationships and data macros run for every write inside, and a refused record is refused as ever (the transaction goes on).
- **What others see.** Only the script works while its transaction is open: what you do meanwhile in the window (a datasheet edit, an import, a design save, Compact and Repair, a macro you start) waits and runs after the transaction ends, so nothing of yours is ever undone with it. What the script itself does through forms (`me.Name = ...`, `docmd.save_record()`) belongs to the transaction. What waits is told on the status bar once it has waited more than a second (*A script is saving its changes: your change waits until it ends.*), the writes run in the order they were asked, and a wait that would never end (the script's transaction is rolled back after a minute without a write) is refused after 63 seconds with a sentence saying the change was not made. The forms the script drives and the data macros they start belong to the script. Other windows read the uncommitted data; another BaseCraft on the same file cannot write until it ends: it waits a few seconds, then is told *The data file is busy on another workstation. Try again in a moment.* and changes nothing (nothing of a transaction is ever half written, even when BaseCraft is killed meanwhile: the next opening plays the journal back).
- **It never stays open for ever.** A transaction left open when the script ends, fails or is stopped is rolled back (the Immediate window says so), and closing the window rolls it back. One with no write for a minute is rolled back too and is then **lost**: every later write of that script is refused with a sentence until it calls `rollback()` or ends, so "all or none" is never broken. A `msgbox` or `inputbox` left open inside a transaction is the usual cause: answer boxes before `begin_trans()` or after `commit_trans()`.
- **Linked files and servers.** A linked BaseCraft file takes part (its own transaction, with the same levels, committed and rolled back together). A server's table does not: writing to one inside a transaction is refused with a sentence.
- **Speed.** Each write outside a transaction is committed to the disk on its own. Reading and rewriting 10,000 records one by one took about 8 ms a record alone and 2.8 to 4.9 ms inside `with transaction():` in the measure made for this release (Windows, local disk, a busy PC: the figures move from one run to the next).
- **Not on the web.** A web application is one session for every account; its scripts cannot begin a transaction.

### Errors and "Debug"

Every error a script can meet is a sentence in the language of the interface, never an internal code. A failure of BaseCraft is a `basecraft.BaseCraftError` with `e.number` (the number Access gives the same failure: 11 division by zero, 13 type mismatch, 2105 record not found, 2501 action cancelled...; 2004 when Access has no word for it), `e.description` (the sentence, also `str(e)`), `e.code` and `e.line`. Catch the kind you want: `NotFoundError`, `InvalidArgumentError` (also a `ValueError`), `ReadOnlyError`, `CancelledError`, `SaveRefusedError`, `TransactionError`.

```python run
import basecraft
try:
    eval_expr("1/0")
except basecraft.BaseCraftError as e:
    print(e.number, e.description)
```

When Python fails in an event, BaseCraft shows the **Python Error** box: the error type and message, `Module Calculs, line 3`, and the full traceback in a collapsible section. **Debug** opens the module in the editor with the cursor on that line, the line marked and the message in the bar under the editor. **End** closes the box. The event is cancelled when it can be.

Ctrl+Break stops the innermost running call, so a runaway button in a dialog form can be stopped while the caller keeps waiting and the dialog stays usable. A **RunCode** failure is the macro action's failure: handle it with *OnError*, or the Action Failed box appears, with **Debug** when the cause is a Python error. In runtime mode, which has no module editor, the box has no **Debug** button.

### Your functions in expressions

A function exported by a module can be called anywhere BaseCraft evaluates an expression, with the same `=function(args)` syntax as events. Arguments may be fields, controls and other expressions: `=remise([Prix])`. Names are resolved case-insensitively and come from the module's saved exports, so BaseCraft starts as fast as before; Python itself starts at the first real call.

**Where it works**

- A calculated control on a form or report (Control Source `=remise([Prix])`), including aggregates over it (`=Sum(remise([Prix]))`) and report print preview and PDF export, which show the same text.
- Macro conditions (`If remise([TempVars]![p]) > 5`) and macro arguments.
- A control's *Validation Rule* (a criterion with an implicit subject, so write `<remise(200)`, not `remise([Prix])<100`) and its *Default Value*.

**Where it is refused, and why.** Queries (SQL view and design grid), filters, and the Validation Rule and Default Value of tables and fields are computed by the data engine, which never runs Python. Using a function there gives the message *The Python function remise cannot be used here: queries, filters and table rules are computed by the data engine*, at design time when possible, otherwise when the query runs. A stored query that already calls one (for example an imported one) shows the same message when opened. Compute the value in a form or report instead, or fetch the rows with `db.open_recordset` inside a function.

Name AutoCorrect does not rewrite field names inside Python calls (`=remise([Prix])`): renaming such a field reports the expression.

**What you see**

- A function that is missing (removed, renamed, or the module not saved) gives `#Name?`; restoring it brings the value back without reopening the form.
- An error inside the function, or a result BaseCraft cannot show (a list, for example), gives `#Error` in the control; the traceback is not shown for an expression.
- While content is disabled, nothing runs: a form or report shows `#Name?`, a macro stops as blocked, a control rule refuses the record and a control default stays empty, and the security bar appears. **Enable Content** recalculates open forms and reports.
- Calls of an expression run quietly: typing in a field never waits for them and never loses a key (the events of the form are another matter: see *Typing and events*). Only a call that lasts longer than 2 seconds darkens the window with the Python veil; **Ctrl+Break** then interrupts it, the control shows `#Error` and the form is usable again.

## Converting macros to Python

In **Macro Design**, the **Convert Macros to Python** button (Tools group) turns the open macro into Python. It is available for a saved or new macro in a database you can change; it is disabled for the macro embedded in a form or report event (use the form or report variant below). A macro that is new or modified is saved first (BaseCraft asks).

A dialog offers two options, both ticked: **Add error handling to generated functions** (the body of each function runs in a `try` and a failure shows a message box) and **Include macro comments** (comments and group names become `#` lines). The result is a new module named `Converted_Macro_<macro>` (a number is added if the name is taken; an existing module is never overwritten). The macro itself is not changed, and the module is not opened.

- The macro becomes a function named after it, and each submacro a function `<macro>_<submacro>`. Characters that Python does not allow in a name become `_`, and a name that is a Python keyword, a built-in expression function or one of `msgbox`, `docmd`, `tempvars`... gets a trailing `_`.
- Most actions become `docmd.<action>(...)` with keyword arguments (arguments left at their default are omitted). `SetTempVar`, `RemoveTempVar` and `RemoveAllTempVars` become `tempvars[...]`; `SetValue` becomes `forms["F"]["C"].value = ...` (or `me["C"].value`); `MessageBox` becomes `msgbox(...)`; `RunMacro` becomes `docmd.run_macro(...)` (with a `for` or `while` loop for a repeat count or condition); `RunCode` becomes a call of the module's function; `StopMacro` becomes `return`; `SetLocalVar` becomes `localvars["name"] = ...`. `If`, `Else If` and `Else` become `if`, `elif` and `else`.
- Python only writes what is identical in BaseCraft: literals (numbers, text, `True`, `False`, `None`) and a plain reference (`TempVars`, a form control, a local variable) given straight to an argument. Every expression that applies an operator or a function, and every `If` or repeat condition, is kept as `eval_expr("...")` or `eval_cond("...")`, so Null, type coercion and truthiness behave as in the macro. A `=` text argument becomes `eval_text("...")`, which gives the text the macro would use. A literal text argument stays a plain string.
- Local variables of a function are kept in a dictionary `localvars`; a variable that was never set reads `None` (Null). An expression that combines a local variable with an operator, a `WhereCondition` that mentions `[LocalVars]` or `[MacroError]` cannot be evaluated by Python: it is marked as a TODO.
- A `RunCode` call is written with the function name exactly as the module exports it.
- **OnError**: `OnError Next` wraps each following action in `with suppress(Exception):`, and `OnError` to a submacro wraps the rest of the list in `try ... except Exception:` that calls the submacro's function and returns. It applies to the rest of its own list and the lists nested in it, and then stops; in the macro engine an `OnError` inside an `If` branch stays in force after the `If`.
- **To finish by hand**: what cannot be converted (an unknown action, a `[MacroError]` reference, an expression or filter that reads a local variable or `[MacroError]`, a `SetValue` on something other than a control) is written as `# TODO(convert): ...` followed by `raise NotImplementedError(...)`, so a run fails visibly instead of skipping the step. `StopAllMacros` becomes `return` (it does not stop the macros that called it) and a `RunCode` whose function is in no module is written as a plain call; both are marked. BaseCraft ends with a message that counts these items: search the module for `TODO`.


### Forms and reports: embedded macros to code-behind

In **Form Design** or **Report Design**, **Tools** › **Convert Macros to Python** converts every embedded event macro of the object. The same two options apply. Each macro becomes a function of the object's code-behind module (see *Code-behind*, below), named like its procedure (`cmdValider_Click`, `Form_Open`), and the event becomes `[Event Procedure]`. The change to the design can be undone and is saved with the form or report; the module is saved at once. An event whose procedure already exists in the module is left as it is. Events that name a saved macro are not converted.

## Code-behind

Instead of `=function()`, an event can be set to `[Event Procedure]`: it runs a function of the object's own module, as Access runs VBA in a form's class module. The module is named `Form_<name>` or `Report_<name>` (characters Python does not accept become `_`) and the function `<Control>_<Event>`: `cmdValider_Click`, `Montant_BeforeUpdate`; `Form_Open`, `Form_Current` for the form itself, `Report_Open`, and `Detail_Format` for a report section. `me` is the object, as in any event. A missing module or function does nothing.

In the Property Sheet's Event tab, choose **...** and **Code Builder**: BaseCraft sets `[Event Procedure]`, creates the module and the function if needed, and opens it. **...** on an `[Event Procedure]` opens it again. **View Code** does the same for the selected control's event, and opens the object's module when nothing is bound. Code-behind modules appear under *Modules*; their functions are not offered to `=function()` events. The module belongs to its form or report: renaming the object renames the module, copying it (Copy and Paste, or a copy under a new name) copies the module, and deleting it deletes the module, as one operation. Two names that would give the same module name (`A B` and `A_B`) are refused with a message, as is a name whose module already exists for another object.

## VBA converted from Access

From 0.8.0, when you import an Access database, BaseCraft converts its VBA to Python (0.7.0 and earlier keep it as commented Python): standard modules, class modules, and the code behind forms and reports. Nothing is run during the import, and the conversion is the same every time for the same VBA. A module or procedure never stops the import; what cannot be carried is reported.

**What is converted**
- Procedures: `Sub` and `Function` (with `Optional` arguments and default values), `Property Get/Let/Set`, `If`, `Select Case`, `For`, `For Each`, `Do`, `While`, `With`, arrays, `Const`, `Exit`.
- Event procedures of forms, reports and controls (`cmdOk_Click`, `Form_Open`...), wired as `[Event Procedure]` (see *Code-behind*).
- `Me`, `Forms!F!Control`, `DoCmd` (to `docmd`; `DoCmd.RunSQL` becomes `db.execute(...)`, and with a `UseTransaction` argument it gets a TODO), `CurrentDb` (`Execute`, `OpenRecordset`), `MsgBox` and `InputBox`. `DoCmd.TransferSpreadsheet` exporting to `.xlsx` becomes `docmd.export_with_formatting`; an import, a link, an old `.xls` format, a range, `HasFieldNames False`, a table or query name that is not in the database (or is both a table and a query), or a file name that cannot be written as text gets a TODO.
- Recordsets: `OpenRecordset`, `MoveNext`, `EOF`, `AddNew`, `Edit`, `Update`, `FindFirst`, `rs!Field`. The members are described in *Form, control and recordset members for converted VBA*, above.
- Error handling: `On Error Resume Next` (each statement then carries on after an error, and `Err` keeps the error), `On Error GoTo 0`, and the classic handler (`On Error GoTo ErrHandler ... Exit Sub ... ErrHandler:`). It becomes `try` / `except` only when the procedure is a Sub or a Function whose protected part ends with `Exit Sub` (or `Exit Function` in a Function), with no `On Error` statement in the protected part and no `On Error GoTo <label>` in the handler (`On Error Resume Next` and `On Error GoTo 0` in the handler are converted; an `On Error Resume Next` before the `On Error GoTo` line is too), and the handler ends with `Resume <exit label>` (a label whose only statement is `Exit Sub` or `Exit Function`) or simply ends. Otherwise the `On Error GoTo` line gets a TODO, and so does the handler's label, unless it is an exit label. `Resume Next` and other `Resume` forms at the end of a handler get a TODO. An `On Error` statement inside a block (`If`, a loop, `Select`...) gets a TODO, and its procedure gets one TODO line at its top: check which statements ignore errors.
- Class modules (`Private` fields, properties, methods, `Class_Initialize`) as Python classes; `Dim o As New Cls` and `Set o = New Cls`. On an instance of a class module, `For Each` over it gets a TODO; when the class has a default member, that member (`o(1)`, or `o` used as a value) gets a TODO too.
- Public variables and constants of other modules, called by their module name.
- User types (`Type ... End Type`) as a Python class with one attribute per field. A variable of the type (`Dim t As Tx`, an array of them, a Function result, a field of another type) holds a value of its own from the start, and `a = b` copies it; when the type holds an object or a `Variant`, that copy gets a TODO. A type with a field BaseCraft cannot start with certainty (an array with a lower bound other than 0, or with several dimensions) stays a TODO. A variable declared with an `Enum` type is a number.
- An argument left out (`Edit t, , 3`): the arguments after it are passed by name, for a procedure of the database or a method of a class module. A `.Name` or `!Field` written after a space is a member of the `With` object, as in VBA.
- `Me.Field` for a field of the record source that has no control, when the form is based on a query or an SQL text (the fields of a table are known, and a name that is none of them gets a TODO). A name VBA writes with `_` for a control or field whose name has a space or another character (`Me.Customer_ID` for `Customer ID`) is found; a name with `_` that matches nothing gets a TODO. `Me.MyProc` calls the module's own procedure, and `Me.Undo` is `me.undo_record()`.
- A recordset behind a property or a method of a class module, or a Function, declared `As DAO.Recordset`: its members are converted as a recordset's.
- `Me.Parent` in the code of a form shown in a subform control (`Me.Parent.Total.Requery`, `Me.Parent.Form.Name`, `Set f = Me.Parent`) to `me.parent`. A Public procedure of a form's own module called through the form (`Me.Parent.MyProc 1`, `x = Forms!F.MyFunc(2)`) becomes `me.parent.MyProc(1)`, `forms.F.MyFunc(2)`: it runs with `me` being that form. An argument passed by name there gets a TODO.
- DAO as Python has it now: `DBEngine.BeginTrans`, `DBEngine.Workspaces(0).BeginTrans` or a `Workspace` variable's `BeginTrans` / `CommitTrans` / `Rollback` to `db.begin_trans()`, `db.commit_trans()`, `db.rollback()`; `FindFirst`, `FindNext`, `FindPrevious`, `FindLast`, `Move`, `Seek` (with a text comparison), `Clone`, `Filter` and `Sort` then `OpenRecordset`, `Index`, `AbsolutePosition`, `LastModified` and `RecordCount` (exact here) to the same names in snake case; `OpenRecordset(src, dbOpenSnapshot)` (or `dbOpenTable`, `dbOpenDynaset`, `dbOpenForwardOnly`, a number) to `type='snapshot'`...; `Execute sql` without `dbFailOnError` to `db.execute(sql, fail_on_error=False)` (the records that fail are skipped, as DAO), with it to the plain call; `RecordsAffected` to `db.records_affected`. `GetRows` and a recordset's `Type` read as a number stay a TODO (Python's differ).
- `CurrentDb.QueryDefs("q")` with `.Parameters("p") = v`, `.Parameters!p`, `qdf!p` and `.OpenRecordset` to `db.query_def("q")`. A parameter or a query chosen by its number, the query's `SQL` and `Execute` get a TODO.
- `TempVars` (`TempVars!x`, `TempVars("x")`, `.Add`, `.Remove`, `.RemoveAll`) to `tempvars`; `Screen.ActiveForm` and `Screen.ActiveControl`; `Beep` and `Debug.Print`. `Quit` and `Application.Quit` get a TODO: converted, they would close BaseCraft whenever a check that is not converted (a file, a linked table) answers no.
- `Split`, `Join`, `UBound`, `LBound`, `InStrRev`, `Asc`, `Chr`, `Array`, and `ReDim Preserve` of an array with one dimension. The DAO and comparison constants (`dbOpenDynaset`, `vbBinaryCompare`...) and the Access constants BaseCraft knows (`acNewRec`, `acCmdSaveRecord`...) are their numbers when used as values.

**The original VBA is kept.** Each converted module keeps the original VBA text, hidden: it is not shown in the editor and does not run. Nothing is lost if the conversion has a TODO.

**`# TODO VBA (line n, reason): <VBA line>`.** When a line cannot be translated with certainty, BaseCraft does not guess: it writes the original line as a comment, with its line number in the original VBA and a reason, and the rest of the module still works. A procedure that needs such lines calls on you to finish them by hand: search the module for `TODO VBA`. The import report gives the number of TODO per module.

| Reason | What it means |
|---|---|
| `unparsed` | BaseCraft did not understand the statement. |
| `unknownName` | The name is not a procedure, variable, constant or function BaseCraft knows (for example a procedure that lives in a library). |
| `unknownMember` | A property or method of a form, control or object that has no equivalent in BaseCraft, for example `Me.AllowEdits` or the `SQL` of a query definition. |
| `office` | Automation of Excel, Word or another Office program. |
| `createObject` | `CreateObject` or `GetObject`: BaseCraft cannot start other programs. |
| `shell` | `Shell`, `Environ`, `WScript` or another call to the operating system. |
| `files` | Reading or writing a file (`Open`, `Print #`, `Dir`, `Kill`...): Python in BaseCraft cannot reach your disk. |
| `declare` | A `Declare` of a Windows API function. |
| `byRef` | An argument passed `ByRef` that the procedure changes: a Python function cannot change its caller's variable. |
| `onErrorGoto` | An `On Error GoTo` that is not the classic handler shape. |
| `goto` | `GoTo` or `GoSub`. |
| `eventArg` | An event argument (`Cancel`, `KeyAscii`...) that BaseCraft's event does not give. |
| `implements` | `Implements` another class. |
| `withEvents` | A `WithEvents` variable. |
| `userType` | A `Type ... End Type` user-defined type with a field that has no certain initial value (see *What is converted*). |
| `terminate` | `Class_Terminate`: Python has no moment when an object ends that is as certain. |
| `approx` | A translation that is close but not identical (for example an `As New` variable first used later, or a `Property Let` with several arguments). |

**`basecraft.vba`.** The converted code starts with `from basecraft import vba` and uses it to keep VBA's behaviour: `None` is Null and `vba.EMPTY` is Empty (an unset `Variant`); a missing `Optional` argument is `vba.MISSING`. Operators go through `vba.add`, `vba.and_`, `vba.s`... when a Null or a text-and-number mix could appear, so `Null + 1` is Null and `"1" + 2` is 3 as in Access. Text is compared like Access does it: without regard to case when the module says `Option Compare Database` or `Option Compare Text` (Access writes `Option Compare Database` in every new module), and exactly, with case, when it says `Option Compare Binary` or has no `Option Compare` line. Integer division `\` becomes `vba.idiv`, which rounds its operands first, as VBA does. A value that may be Null or Empty (a field, a control, a `Variant`, `Nz(x)`) assigned to a `String`, number, `Boolean` or `Date` variable or Function result goes through `vba.to_str`, `vba.to_num`, `vba.to_bool` or `vba.to_date`, as VBA converts on assignment: Empty becomes `""`, 0, `False` or day zero, Null raises error 94, and a whole-number type rounds (banker's rounding) and raises Overflow (6) outside its range. `vba.Replace` compares exactly (binary) unless its `compare` argument is 1. It also has the built-ins converted code calls: `vba.Nz`, `vba.IIf`, `vba.IsNull`, `vba.Left`, `vba.Mid`, `vba.InStr`, `vba.Val`, `vba.DLookup` and the other eleven domain functions (the same call as a control's `DLookup`, through the data engine: the criterion is an Access criterion text, not a BaseCraft SQL fragment), `vba.Collection`, the array helpers (`vba.Split`, `vba.Join`, `vba.UBound`, `vba.LBound`, `vba.Array`, and `vba.preserve(a, n, default)` for `ReDim Preserve`; an array is a Python list whose first index is 0), `vba.InStrRev`, `vba.Asc`, `vba.Chr`, and any other function of the expression library by name (the whole list is in [Expressions](expressions.md)). You can use them in your own code.

**Modules imported by BaseCraft 0.6.0** were kept as commented VBA. Open such a module and click **Convert VBA to Python** (module editor ribbon, or the navigation pane's menu on the module). BaseCraft asks for confirmation and replaces the comments with Python; Ctrl+Z in the editor undoes it. The command only works on a module you have not edited since the import.

## Autocomplete

In the module editor, typing `forms.`, `forms["`, `reports.`, `reports["` offers your forms and reports; after `forms.Name.` it offers the form's controls and methods. `docmd.` offers the macro actions, and the quoted name in `db.open_recordset("` and `docmd.run_macro("` offers your tables, queries and macros. `app.` and `tempvars.` offer their members. This is not general Python completion (no Jedi): names from your own code and the standard library are not suggested.

## View Code

On a form or report in Design or Layout view, the **View Code** button of the ribbon opens the module of the function used by the selected control's event (or by the form's event, when nothing is selected), with the cursor on its `def`. With no function bound, it opens the object's code-behind module, creating it. It does not exist in runtime mode.

## What Python cannot do

Python in BaseCraft is a closed room:

- **No files of its own.** Python code cannot read or write anything on your disk. Two exceptions. First, the macro actions that move files, called through `docmd`: `docmd.import_export_text(...)`, `docmd.import_export_spreadsheet(...)`, `docmd.export_with_formatting(...)` and `docmd.run_saved_import_export(...)`. BaseCraft does the work, as it does for a macro: only while the database's content is enabled, and with the checks of the interface on the file name. Second, `save_to(path)` on an attachment of your database writes that one file, and only when the database's content is enabled, to a full path (a local one, or a network folder) in a folder that exists, never over a file that already exists and never over the open database. The file name must have an extension. Programs, scripts, shortcuts, help files, Office files that can hold macros and system files (`.exe`, `.bat`, `.ps1`, `.lnk`, `.url`, `.chm`, `.docm`, `.xlam`, `.rdp`, `.sys`...) are refused, and so are names Windows would change (a trailing dot or space, `:`, device names such as `nul`), the Startup folders of Windows and BaseCraft's own settings folder.
- **No network.** Any attempt to reach a web address fails with an error line.
- **No programs.** It cannot start other programs or reach the system.

It can use only what BaseCraft hands it: your modules, the standard library, numpy, pandas, `msgbox`, `inputbox`, and the BaseCraft objects described above (`forms`, `db`, `docmd`...), which follow the same rules as the interface.

## When content is disabled

Like macros, Python code is disabled in a database you have just opened until you click **Enable Content** in the security bar (or the file sits in a trusted folder). While content is disabled, nothing you wrote runs: not a module, not a line typed in the Immediate window. Python itself does not even start. You can still open and edit modules. Clicking **Enable Content** is enough; you do not need to reopen the database.

A database with no active content at all (nothing that would need to be enabled) lets you run code in the Immediate window freely.

Macros, modules and event code brought by an import (from an Access file, for instance) are received, not written by you: unless the database sits in a trusted folder, the security bar appears as soon as the import ends, and nothing of it runs until you click **Enable Content**.

## Runtime mode

In runtime mode (a `.basecraftr` base), modules, events and Python functions in expressions keep working. Runtime mode has no module editor, no Immediate window, no builders and no **View Code**. A Python error shows its box without **Debug**.

## Size and memory

Python adds about **21.3 MB** of files to BaseCraft (the Python core 13.4 MB, numpy 3.0 MB, pandas 4.2 MB, and three small helper packages for pandas).

BaseCraft itself starts as fast as before: Python is loaded only when needed. Loading Python and importing pandas take memory in the window. When a database with modules is opened and content is enabled, BaseCraft prepares Python in the background shortly after opening, so that the first call is quick.

## What is not there

Still out of reach: breakpoints and step-by-step execution in the editor, Python-language completion, and Python in queries or table rules (by design: the data engine never runs Python). Python code cannot open a file itself; to import or export a file, call the macro actions through `docmd` (see *What Python cannot do*).
