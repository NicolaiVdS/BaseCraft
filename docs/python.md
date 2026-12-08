# Python in BaseCraft

BaseCraft can run Python code, in place of the VBA you would write in Access. It gives you **modules** (files of Python functions), the **Immediate window** to try code on the spot, two ready-made dialogs (`msgbox` and `inputbox`), and Python that **reacts to events** and works on your **forms, reports and data** (see *Python in your application* below). Python in expressions comes in the next release (see the end of this page).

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

## The Immediate window

Press **Ctrl+G** (or **Create** › **Python Editor**) to open the Immediate window at the bottom of the screen. Press Ctrl+G again to hide it; its content is kept.

| You type | What happens |
|---|---|
| `?2+2` | Prints the value of the expression: `4` |
| `x = 5` | Runs the statement. `x` stays available for the next lines. |
| `import Outils` then `?Outils.double(21)` | Uses your modules: prints `42` |
| `?1/0` | Prints the error, here `ZeroDivisionError` |

Press the **Up** and **Down** arrows to bring back the lines you typed before.

The first line you run in a session takes a few seconds, while Python starts. The input is greyed out until it is ready.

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

`numpy` and `pandas` (with their own requirements) come with BaseCraft; just `import numpy` or `import pandas`. They load the first time you import them, in a few seconds, and need no internet connection. No other package is available, and nothing can be installed.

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
| After Del Confirm (form) | `status` | `0` deleted, `1` cancelled by code, `2` cancelled by the user. |
| On Key Down (control) | `key_code`, `shift` | The key, as Windows numbers it (Enter 13, Esc 27, A 65), and `shift`: 1 Shift + 2 Ctrl + 4 Alt. The key has already acted: it cannot be changed or cancelled. |

```python
def Ville_NotInList():
    if msgbox(f"Add {event.new_data}?", buttons="yes_no") == "yes":
        db.open_recordset("Villes").add({"Nom": event.new_data})
        event.response = 2
    else:
        event.response = 0
```

Reading a name the event does not give, or setting one it does not let you set, raises `AttributeError`. VBA converted at import reads and sets them the same way (`NewData` becomes `event.new_data`, `Response = acDataErrAdded` becomes `event.response = 2`).

Other events, as in Access: On Dirty (form) runs at the first change of a record, and when cancelled the change is undone; a form's own On Got Focus runs only when none of its controls can take the focus; a report's On Load runs when its preview opens (not when it is printed or exported); Before Del Confirm and After Del Confirm do not run when the option *Confirm record changes* is off.

### Object reference

Names of forms, reports and controls are used as stored and are not case-sensitive. `forms.Clients` works for names that are valid Python names and not a member of the object; otherwise write `forms["Nom client"]`.

| In Python | What it does |
|---|---|
| `forms["F"]`, `forms.F`, `"F" in forms`, `len(forms)`, `for name in forms` | The forms that are open. Asking for a form that is not open raises `KeyError`. |
| `form.name` | The form's name. |
| `form["C"].value`, `form.C.value` | Reads or writes a control's value. |
| `ctl.visible`, `enabled`, `locked`, `caption`, `fore_color`, `back_color`, `left`, `top`, `width`, `height` | Reads or writes the property of a control. |
| `form.requery(control=None)`, `go_to_record(record="next", offset=1)`, `go_to_control(name)`, `save_record()`, `undo_record()`, `delete_record()`, `refresh_record()`, `apply_filter(where)`, `show_all_records()` | The form's actions. `delete_record()` asks for confirmation as the user gets it. |
| `reports["R"]`, `reports.R`, `rpt["C"].value` | The reports that are open; reads a control's value. |
| `rpt["C"].visible = ...`, `rpt["C"].value = ...`, `rpt.section.visible = ...`, `rpt.section.height = ...` | In a report's On Format and On Print events only. |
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
| `form.recordset_clone` | The same records, starting on the form's current record, but independent: moving it does not move the form. |
| `form.parent` (`me.parent`) | The form that shows this one in a subform control, as `Me.Parent` in Access: `me.parent.Total.requery()`, `me.parent.Name.value`. In the procedures of a form shown in a subform control, `me` is that subform (the one of the record on screen), and `screen.active_form` is the form that holds it. A form that is in no subform control raises an error. Read-only. |
| `form.MyProc(args)` (`me.parent.MyProc()`, `forms.F.MyProc(1)`) | Runs the procedure `MyProc` of that form's own module (`Form_F`) and gives its result, as `Me.Parent.MyProc` or `Forms!F.MyProc` in Access. In that procedure `me` is that form, not the form whose event is running. The form must be open, and the name must not be one of the form's own members (`requery`, `filter`...). |
| a control named like a form member (`caption`, `filter`, `dirty`, `bookmark`, `record_source`, `recordset`...) | Reach it as `forms.F["caption"]` or `me["caption"]`: the attribute is the form's property. |
| `form.refresh()` | Shows the changes others made to the current record. |
| `ctl.requery()`, `ctl.set_focus()` | A control's actions. |
| `combo.row_source`, `list_count`, `list_index` | A combo or list box's rows source (read/write), number of rows and the row of its value (`list_index = n` picks that row; `-1` none). `list_count` is read-only. |
| `combo.column(n, row=None)` | Column `n` (0 = the first, hidden ones included) of the selected row, or of row `row`; `None` when there is no such row. |
| `subform_ctl.form` | The form a subform control shows: `me.Lines.form.Qty.value`, `forms.F.Lines.form.requery()`. As in Access, a subform is loaded before the form that holds it: that form's On Load and first On Current find it there, its own On Open, On Load and first On Current done. Not that form's On Open, which runs before the form shows: the subform is not there yet (an error says so). |
| `rs.find_first(criteria)`, `rs.no_match`, `rs.bookmark` | Moves to the first record for which a filter expression such as `[Id] = 2` is true; `no_match` is `True` when there is none. `bookmark` identifies the current record and can be set back. |

Setting a name that is not a form property (`forms.F.foo = 1`) raises an error; it never creates an attribute.

### `docmd`: macro actions

`docmd.open_form("F", where_condition="[Id] = 3")` runs the macro action OpenForm. The action name is written in snake case (`open_form`, `run_sql`, `go_to_record`, `set_warnings`); `close` stands for CloseWindow. Keyword arguments use the action's argument names the same way (`where_condition`); positional arguments follow the order of the macro builder. A required argument left out raises `TypeError`; a value that is not allowed raises an error naming the argument.

The same rules as a macro apply, including `docmd.set_warnings(False)`, which lasts for the Python call that made it.

A few actions have a Python equivalent and are refused with a message that names it: `SetValue` (a control's `.value`), `SetTempVar` and `RemoveTempVar` (`tempvars`), `RunMacro` (`docmd.run_macro()`), `MessageBox` (`msgbox()`), `CancelEvent` (`docmd.cancel_event()`), and the macro-flow actions (`StopMacro`, `OnError`, `RunCode`...).

**Dialog forms.** `docmd.open_form("F", window_mode="dialog")` opens the form as a dialog and the calling function **waits** until the dialog is closed. The dialog's own buttons run their Python events normally, nested inside the waiting call. When the dialog closes, the caller carries on and can read what the dialog left, for example in `tempvars`.

### Recordsets: `db`

```python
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
| `rs.edit()`, `rs.add_new()`, then `rs["Name"] = v` and `rs.update()` or `rs.cancel_update()`; `rs.delete()` | Changes the current row, or adds one, in the DAO way. Setting a field outside `edit()` / `add_new()` or moving with an edit open raises an error. After `delete()` there is no current row until you `move_next()` (which goes to the row that followed). A new row is added at the end and the cursor stays where it was. |
| `db.execute(sql, params=None)` | Runs an action query (INSERT, UPDATE, DELETE...) without confirmation and returns the number of records. A SELECT raises an error. `sql` can also be the name of a saved action query: `db.execute("PurgeOld", {"cutoff": d})` (the form a web application allows, which refuses SQL text; Publish for web converts SQL text to it). |
| `q = db.query_def("Name")`, `q.parameters["p"] = v`, `q.open_recordset()` | A saved query and the values of its parameters, as `CurrentDb.QueryDefs("Name")` in Access: set the parameters (by name, with or without brackets, without regard to case), then open it. The same as `db.open_recordset("Name", {"p": v})`. A name that is no saved query raises its error when the recordset is opened. |

```python
rs = db.open_recordset("Commandes")
while not rs.eof:
    rs.edit()
    rs["Montant"] = rs["Montant"] * 2
    rs.update()
    rs.move_next()
```

Writes follow the rules of the interface: a required field, a validation rule or a read-only query refuses the change with the same message, as a Python error (`BaseCraftError`), and nothing is half-written.

**Deleting while looping.** Deleting rows with `row.delete()` inside the `for` loop is safe: the loop does not skip the rows that follow. Deleting with `db.execute("DELETE ...")` during the loop is not compensated, so the loop may skip rows. Collect first, or run the query after the loop.

### Errors and « Debug »

When Python fails in an event, BaseCraft shows the **Python Error** box: the error type and message, `Module Calculs, line 3`, and the full traceback in a collapsible section. **Debug** opens the module in the editor with the cursor on that line, the line marked and the message in the bar under the editor. **End** closes the box. The event is cancelled when it can be.

Ctrl+Break stops the innermost running call, so a runaway button in a dialog form can be stopped while the caller keeps waiting and the dialog stays usable. A **RunCode** failure is the macro action's failure: handle it with *OnError*, or the Action Failed box appears, with **Debug** when the cause is a Python error. In runtime mode, which has no module editor, the box has no **Debug** button.

### Your functions in expressions

A function exported by a module can be called anywhere BaseCraft evaluates an expression, with the same `=function(args)` syntax as events. Arguments may be fields, controls and other expressions: `=remise([Prix])`. Names are resolved case-insensitively and come from the module's saved exports, so BaseCraft starts as fast as before; Python itself starts at the first real call.

**Where it works**

- A calculated control on a form or report (Control Source `=remise([Prix])`), including aggregates over it (`=Sum(remise([Prix]))`) and report print preview and PDF export, which show the same text.
- Macro conditions (`If remise([TempVars]![p]) > 5`) and macro arguments.
- A control's *Validation Rule* (a criterion with an implicit subject, so write `<remise(200)`, not `remise([Prix])<100`) and its *Default Value*.

**Where it is refused, and why.** Queries (SQL view and design grid), filters, and the Validation Rule and Default Value of tables and fields are computed by the data engine, which never runs Python. Using a function there gives the message « The Python function remise cannot be used here: queries, filters and table rules are computed by the data engine », at design time when possible, otherwise when the query runs. A stored query that already calls one (for example an imported one) shows the same message when opened. Compute the value in a form or report instead, or fetch the rows with `db.open_recordset` inside a function.

Name AutoCorrect does not rewrite field names inside Python calls (`=remise([Prix])`): renaming such a field reports the expression.

**What you see**

- A function that is missing (removed, renamed, or the module not saved) gives `#Name?`; restoring it brings the value back without reopening the form.
- An error inside the function, or a result BaseCraft cannot show (a list, for example), gives `#Error` in the control; the traceback is not shown for an expression.
- While content is disabled, nothing runs: a form or report shows `#Name?`, a macro stops as blocked, a control rule refuses the record and a control default stays empty, and the security bar appears. **Enable Content** recalculates open forms and reports.
- Calls run quietly: typing in a field never waits for Python and never loses a key. Only a call that lasts longer than 2 seconds darkens the window with the Python veil; **Ctrl+Break** then interrupts it, the control shows `#Error` and the form is usable again.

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

**`basecraft.vba`.** The converted code starts with `from basecraft import vba` and uses it to keep VBA's behaviour: `None` is Null and `vba.EMPTY` is Empty (an unset `Variant`); a missing `Optional` argument is `vba.MISSING`. Operators go through `vba.add`, `vba.and_`, `vba.s`... when a Null or a text-and-number mix could appear, so `Null + 1` is Null and `"1" + 2` is 3 as in Access. Text is compared like Access does it: without regard to case when the module says `Option Compare Database` or `Option Compare Text` (Access writes `Option Compare Database` in every new module), and exactly, with case, when it says `Option Compare Binary` or has no `Option Compare` line. Integer division `\` becomes `vba.idiv`, which rounds its operands first, as VBA does. A value that may be Null or Empty (a field, a control, a `Variant`, `Nz(x)`) assigned to a `String`, number, `Boolean` or `Date` variable or Function result goes through `vba.to_str`, `vba.to_num`, `vba.to_bool` or `vba.to_date`, as VBA converts on assignment: Empty becomes `""`, 0, `False` or day zero, Null raises error 94, and a whole-number type rounds (banker's rounding) and raises Overflow (6) outside its range. `vba.Replace` compares exactly (binary) unless its `compare` argument is 1. It also has the built-ins converted code calls: `vba.Nz`, `vba.IIf`, `vba.IsNull`, `vba.Left`, `vba.Mid`, `vba.InStr`, `vba.Val`, `vba.DLookup` and the other domain functions, `vba.Collection`, the array helpers (`vba.Split`, `vba.Join`, `vba.UBound`, `vba.LBound`, `vba.Array`, and `vba.preserve(a, n, default)` for `ReDim Preserve`; an array is a Python list whose first index is 0), `vba.InStrRev`, `vba.Asc`, `vba.Chr`, and any other function of the expression library by name. You can use them in your own code.

**Modules imported by BaseCraft 0.6.0** were kept as commented VBA. Open such a module and click **Convert VBA to Python** (module editor ribbon, or the navigation pane's menu on the module). BaseCraft asks for confirmation and replaces the comments with Python; Ctrl+Z in the editor undoes it. The command only works on a module you have not edited since the import.

## Autocomplete

In the module editor, typing `forms.`, `forms["`, `reports.`, `reports["` offers your forms and reports; after `forms.Name.` it offers the form's controls and methods. `docmd.` offers the macro actions, and the quoted name in `db.open_recordset("` and `docmd.run_macro("` offers your tables, queries and macros. `app.` and `tempvars.` offer their members. This is not general Python completion (no Jedi): names from your own code and the standard library are not suggested.

## View Code

On a form or report in Design or Layout view, the **View Code** button of the ribbon opens the module of the function used by the selected control's event (or by the form's event, when nothing is selected), with the cursor on its `def`. With no function bound, it opens the object's code-behind module, creating it. It does not exist in runtime mode.

## What Python cannot do

Python in BaseCraft is a closed room:

- **No files.** It cannot read or write anything on your disk. The one exception: `save_to(path)` on an attachment of your database writes that one file, and only when the database's content is enabled, to a full path (a local one, or a network folder) in a folder that exists, never over a file that already exists and never over the open database. The file name must have an extension. Programs, scripts, shortcuts, help files, Office files that can hold macros and system files (`.exe`, `.bat`, `.ps1`, `.lnk`, `.url`, `.chm`, `.docm`, `.xlam`, `.rdp`, `.sys`...) are refused, and so are names Windows would change (a trailing dot or space, `:`, device names such as `nul`), the Startup folders of Windows and BaseCraft's own settings folder.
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

Python adds about **21.3 MB** of files to BaseCraft (the Python core 13.4 MB, numpy 3.0 MB, pandas 4.2 MB, and three small helper packages for pandas). The Windows installer measured for this release is 130.3 MB.

BaseCraft itself starts as fast as before: Python is loaded only when needed. Loading Python's core adds about 130 MB of memory to the window; importing pandas adds about 150 MB more (measured in the test window with the editor and Immediate window open, so these are upper bounds for Python alone). When a database with modules is opened and content is enabled, BaseCraft prepares Python in the background a couple of seconds after opening, so that the first call is quick.

## What comes next

Still out of reach: code behind a form (`[Event Procedure]`), recordsets in the style of DAO (`find_first`, `edit`/`update`), exporting or importing files from Python (`docmd.output_to`, `transfer_*`), Python-language completion, and Python in queries or table rules (by design: the data engine never runs Python).
