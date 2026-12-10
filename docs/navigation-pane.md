# Navigation Pane in BaseCraft

The Navigation Pane lists the objects of the open database: tables, queries, forms, reports, macros and modules. This page covers how to group, sort, filter and hide them.

## Categories

The **Navigation Pane header** (the title bar of the pane) opens a menu. Its **Navigate To Category** section picks how the objects are grouped:

| Category | What it shows |
|---|---|
| **Custom** | Your own groups (see below). |
| **Object Type** | One group per kind: Tables, Queries, Forms, Reports, Macros, Modules. |
| **Tables and Related Views** | One group per table. A group holds the table, then every object that depends on it, directly or through a query. Objects that depend on no table go in **Unrelated Objects**. An object appears in every group it belongs to. |
| **Created Date**, **Modified Date** | Today, Yesterday, Last Week, Two Weeks Ago, Three Weeks Ago, Last Month, Older. An object with no date is Older. Weeks start on Sunday in en-US, en-CA, ja, ko, zh-TW, pt-BR and he regions, on Saturday in ar and fa regions, and on Monday elsewhere. Last Week also covers the earlier days of the current week. |

Under **Filter By Group**, pick one group to show only it, or **All Access Objects** to show everything. The choice is kept for the next time you open the database.

Click a group heading to collapse or expand it. **Show All Groups** (background menu) expands every group again.

## The background menu

Right-click an empty part of the pane:

- **Category**: the same category choice as the header menu.
- **Sort By**: Sort Ascending or Descending, then Name, Type, Created Date or Modified Date. **Remove Automatic Sorts** goes back to the default order.
- **View By**: **Details** (name and type), **Icon** (large icons) or **List**.
- **Show All Groups**, **Paste**, **Navigation Options...** and **Search Bar** (show or hide the search box).

## Navigation Options

Open **Navigation Options...** from the background menu, or from File › Options › Current Database. The dialog has two parts.

**Grouping Options**

- Click a category to see its groups. Untick a group to hide it from the pane. You cannot hide the last visible group.
- For **Custom** categories you can add, rename and delete categories and groups, and move a category up or down. Custom categories reorder among themselves; the built-in categories stay first.
- Names must be unique among categories, and among the groups of a category.

**Display Options**

- **Show Hidden Objects**: shows objects marked Hidden, dimmed.
- **Show System Objects**: shown but disabled, see Limits.
- **Show Search Bar**.
- **Open Objects with**: **Single-click** or **Double-click**.

The options are saved in the database file, so each database has its own.

## Custom groups

1. In the Navigation Options dialog, add a custom category, then add groups to it.
2. Pick the category in the header menu.
3. Right-click an object and choose **Add to Group**, then a group, or **New Group...** to create one on the spot.

Objects you have not placed fall into **Unassigned Objects**. An object can be in several groups.

In a custom group:

- **Delete** removes the object from that group only. The object itself stays.
- **Hide in this Group** hides the object in that group only; other groups still show it. With **Show Hidden Objects** on, the hidden object appears dimmed and its menu offers **Unhide**.
- Renaming or deleting an object keeps the groups in step.

## Hidden objects

In **Properties** (right-click an object), tick **Hidden** to hide it from every category. Show it again with **Show Hidden Objects**, or untick **Hidden**.

## Read-only databases and runtime mode

- On a **read-only** database, your category, filter, sort and View By changes last for the session and are not saved. Navigation Options and group edits are refused with the read-only message.
- In **runtime mode** (a `.basecraftr` base), there is no **Tables and Related Views** category: it falls back to Object Type. The background menu has no **Paste** or **Navigation Options...**.
- The header menu still opens when default shortcut menus are turned off.

## Limits

- Show System Objects is not available yet.
- You cannot drag an object into a group; use **Add to Group**.
- Access's own navigation groups are not imported with an Access file.
- Two workstations on the same shared database read the options when they open it. There is no live sync; the last save wins.

## Selecting several objects

Select objects as in a file list: click one, **Ctrl+click** adds or removes one, **Shift+click** selects the range from the last one clicked (in the order the pane shows them). **Ctrl+A** selects every object shown. **Escape** goes back to one object, and a click on an empty part of the pane selects nothing. The pane tells the screen reader how many objects are selected.

With several objects selected:

- **Open** (Enter or the shortcut menu) opens them all, after one question when there are more than ten.
- **Delete** asks once, with the list of the objects. An object that is open is left out, and the message says so; so does an object that other objects use. When it is over, a message tells how many were deleted and names those that were not.
- **Copy**, **Cut** and **Paste** act on all of them. Pasting several objects asks once how to paste them, and a message names those that could not be pasted.
- **Hide** (or Unhide) and **Add to Group** act on all of them.
- **Export** offers only **BaseCraft Database** (see [Repair and copy objects](repair-and-copy-objects.md)). Every other command of the shortcut menu is greyed: Rename, Design View and the others work on one object.

Right-click on a selected object keeps the selection; right-click on another object selects that one alone.

## Renaming in place

**F2**, or **Rename** in the shortcut menu, turns the name into a box in the pane. **Enter** or a click elsewhere renames the object; **Escape** gives up. A name that is not valid, or that already exists, shows the reason and keeps the box open. An object that is open cannot be renamed: close it first.

## Keyboard

In the pane, with an object selected:

| Key | Does |
|---|---|
| Up, Down, Home, End | moves to the previous, next, first or last object (with Shift, selects the range; with Ctrl, moves without selecting) |
| Ctrl+Space | adds or removes the object under the cursor |
| Enter | opens it (Ctrl+Enter: in Design view, for one object) |
| F2 | renames it in its place (refused while it is open, and with several objects selected) |
| Delete | deletes the selected objects, after the question; an open object is refused, as Access does |
| Ctrl+C, Ctrl+X, Ctrl+V | copy, cut and paste objects (the Home tab's Copy, Cut and Paste act on the selected object too) |

Anywhere in the window: Ctrl+W or Ctrl+F4 closes the active object, Ctrl+Tab and Ctrl+Shift+Tab (or Ctrl+F6) go to the next and previous window, F6 and Shift+F6 move between the ribbon, the pane, the document and the property sheet, Ctrl+O opens a database, Ctrl+N creates one (not in a `.basecraftr`), Ctrl+P prints where the view can, Ctrl+F1 collapses or shows the ribbon. On a Mac, Command replaces Ctrl.

Alt (or F10) shows the access keys of the ribbon (KeyTips): a letter on each tab, then a letter on each command of the tab you chose, numbers on the Quick Access Toolbar, and a letter on each command of the File menu. Escape goes back one level. The letters come from the labels in the language in use, so they are unique on each tab in every language, customised tabs included; in English the standard Access letters are kept (Home H, Create C, External Data X, Database Tools Y).
