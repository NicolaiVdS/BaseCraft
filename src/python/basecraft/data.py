"""Recordsets over the bridge (R8): rows are read 1000 at a time."""
import base64

from ._bridge import call
from .errors import BaseCraftError

PAGE = 1000


class RecordsetClosed(BaseCraftError):
    """Access to a recordset after its Close (VBA error 91, mapped in vba.py)."""


class Attachment:
    """One file of an Attachment cell: `name`, `type` (lowercase extension), `size`, `data` (bytes, read when first used), `save_to(path)`."""

    def __init__(self, where, info, live):
        self._where, self._id = where, info['id']
        self.name, self.type, self.size = info['name'], info['type'], info['bytes']
        self._live = live  # the recordset's check: raises RecordsetClosed once it is closed
        self._data = None

    @property
    def data(self):
        self._live()
        if self._data is None:
            self._data = base64.b64decode(call('db.attachmentData', [*self._where, self._id]))
        return self._data

    def save_to(self, path):
        """Writes the file to `path` (a full path, content enabled; a program, script or shortcut file, a file that exists or a missing folder is refused)."""
        self._live()
        call('db.attachmentSave', [*self._where, self._id, str(path)])

    def __repr__(self):
        return f'<Attachment {self.name!r} {self.size} bytes>'


class Row:
    def __init__(self, rs, values, rowid, pos=None, gone=None):
        self._rs, self._values, self._rowid = rs, values, rowid
        self._pos, self._gone = pos, gone  # position seen by the iterator, and its set of deleted positions

    def _key(self, name):
        if name in self._values:
            return name
        for k in self._values:
            if k.casefold() == str(name).casefold():
                return k
        raise KeyError(name)

    def __getitem__(self, name):
        self._rs._live()
        key = self._key(name)
        if self._rs._types.get(key) == 'attachment':  # the files of the cell, not the count the datasheet shows
            if not self._values[key] or self._rowid is None:
                return []
            where = [self._rs._handle, self._rowid, key]
            return [Attachment(where, i, self._rs._live) for i in call('db.attachments', where)]
        return self._values[key]

    def get(self, name, default=None):
        try:
            return self[name]
        except KeyError:
            return default

    def to_dict(self):
        self._rs._live()
        return dict(self._values)

    def update(self, values):
        self._rs._live()
        values = {self._key(k): v for k, v in values.items()}
        res = call('db.save', [self._rs._handle, self._rowid, values])
        if res:  # a key that is the rowid: the record has a new number, the next write goes to it
            self._rowid = res['rowid']
        self._values.update(values)

    def delete(self):
        self._rs._live()
        call('db.delete', [self._rs._handle, self._rowid])
        if self._gone is not None:
            self._gone.add(self._pos)


class Recordset:
    def __init__(self, info, form=None, follow=False):
        # form: the open form this recordset reads (starts at its current record); follow: every move sets the form's bookmark
        self._handle = info['handle']
        self._fields = [f['name'] for f in info['fields']]
        self._types = {f['name']: f['type'] for f in info['fields']}
        self._updatable = info['updatable']
        self._total = info['total']
        self._closed = False
        # DAO cursor (separate from `for row in rs`): position, current row, pending edit values (None: not editing)
        self._pos, self._cur, self._edit, self._new, self._deleted, self._fresh = 0, None, None, False, False, False
        self._no_match = False
        self._form, self._follow = form, follow
        if form is not None:  # starts at the form's current record (none: the first row)
            mark = call('form.prop.get', [form, 'bookmark'])
            i = None if mark is None else call('db.find', [self._handle, None, mark])
            if i is not None:
                self._pos = i

    def _live(self):
        if self._closed:  # nothing cached is returned after close: the host handle is gone
            raise RecordsetClosed('Recordset is closed')

    @property
    def fields(self):
        self._live()
        return self._fields

    @property
    def updatable(self):
        self._live()
        return self._updatable

    def __len__(self):
        self._live()
        return self._total

    def close(self):
        if not self._closed:
            self._closed = True
            call('db.close', [self._handle])

    # ---- DAO-style cursor: move_*, eof/bof, rs["Name"], edit/add_new/update/cancel_update/delete ----
    # ponytail: one row fetched per move (db.page limit 1); batch it if a loop over a huge table is too slow.
    def _load(self):
        self._live()
        page = call('db.page', [self._handle, self._pos, 1]) if 0 <= self._pos < self._total else {'rows': []}
        if page.get('frozen'):  # the host holds the records' list (a key was changed): its length, records gone passed over
            before, self._total = self._total, page['total']
            if not page['rows'] and 0 < self._total <= self._pos < before:  # the last records were gone: the last one that is left
                self._pos = self._total - 1
                return self._load()
        self._cur = Row(self, dict(zip(self.fields, page['rows'][0])), page['rowids'][0]) if page['rows'] else None
        self._fresh = True

    def _ensure(self):  # the first row is read on first use, so a loop with `for row in rs` costs nothing more
        self._live()
        if not self._fresh:
            self._load()

    def _go(self, pos):
        self._live()
        if self._edit is not None:
            raise BaseCraftError('Move without Update or CancelUpdate: finish the edit first')
        self._pos, self._deleted = max(-1, min(pos, self._total)), False
        self._load()
        if self._follow and self._cur is not None:  # past either end (EOF/BOF) the form stays on the last/first record, as in Access
            call('form.prop.set', [self._form, 'bookmark', self._cur._rowid])

    @property
    def eof(self):
        self._ensure()
        return self._cur is None and self._pos >= self._total

    @property
    def bof(self):
        self._ensure()
        return self._cur is None and self._pos < 0

    @property
    def record_count(self):
        self._live()
        return self._total

    def move_first(self):
        self._go(0)

    def move_last(self):
        self._go(self._total - 1)

    def move_next(self):
        self._go(self._pos if self._deleted else self._pos + 1)  # after delete(), the next row has taken the position

    def move_previous(self):
        self._go(self._pos - 1)

    def find_first(self, criteria):
        """Moves to the first record (from the start) for which the criteria (a filter expression, `[Id] = 2`) is true; else `no_match` is True and the cursor stays."""
        self._live()
        i = call('db.find', [self._handle, str(criteria), None])
        self._no_match = i is None
        if i is not None:
            self._go(i)

    @property
    def no_match(self):
        """True when the last find_first found no record."""
        self._live()
        return self._no_match

    @property
    def bookmark(self):
        """A value that identifies the current record: set it back (here, or on a form's `bookmark`) to return to it."""
        return self._row()._rowid

    @bookmark.setter
    def bookmark(self, mark):
        self._live()
        i = call('db.find', [self._handle, None, mark])
        if i is None:
            raise BaseCraftError('Bookmark not found: the record is gone')
        self._go(i)

    def _row(self):
        self._ensure()
        if self._cur is None or self._deleted:
            raise BaseCraftError('No current record')
        return self._cur

    def _known(self, name):
        for f in self.fields:
            if f.casefold() == str(name).casefold():
                return f
        raise KeyError(name)

    def __getitem__(self, name):
        self._live()
        if self._edit is not None and self._new:
            return self._edit.get(self._known(name))
        if self._edit is not None and self._known(name) in self._edit:
            return self._edit[self._known(name)]
        return self._row()[name]

    def __setitem__(self, name, value):
        self._live()
        if self._edit is None:
            raise BaseCraftError('Update or CancelUpdate without AddNew or Edit: call edit() or add_new() first')
        self._edit[self._known(name)] = value

    def edit(self):
        self._row()
        self._edit, self._new = {}, False

    def add_new(self):
        self._live()
        if self._edit is not None:
            raise BaseCraftError('Finish the current edit with update() or cancel_update() first')
        self._edit, self._new = {}, True

    def update(self):
        self._live()
        if self._edit is None:
            raise BaseCraftError('Update or CancelUpdate without AddNew or Edit')
        values, new = self._edit, self._new
        old = None if new else self._row()._rowid
        res = call('db.save', [self._handle, old, values])  # a refused change raises: the edit stays open
        self._edit, self._new = None, False
        if new:
            self._total += 1
            return
        # a key that is the rowid: the host keeps the records' order (its list), the record stays where it was, under its new number
        self._load()
        if res and res['rowid'] != old and self._follow and self._cur is not None:
            call('form.prop.set', [self._form, 'bookmark', self._cur._rowid])

    def cancel_update(self):
        self._live()
        self._edit, self._new = None, False

    def delete(self):
        row = self._row()
        if self._edit is not None:
            raise BaseCraftError('Cannot delete during an edit')
        call('db.delete', [self._handle, row._rowid])
        self._total -= 1
        self._deleted, self._cur = True, None

    def __iter__(self):
        # Positions are those of the table before any delete; each page is requested at
        # next - (rows deleted through this loop's rows before it), since a delete shifts later rows down.
        # Deletes made by other means during the loop (e.g. db.execute) are not compensated.
        gone, nxt = set(), 0
        while True:
            self._live()
            offset = nxt - sum(1 for p in gone if p < nxt)
            page = call('db.page', [self._handle, offset, PAGE])
            for values, rowid in zip(page['rows'], page['rowids']):
                yield Row(self, dict(zip(self.fields, values)), rowid, nxt, gone)
                nxt += 1
            if len(page['rows']) < PAGE:
                return

    def add(self, values):
        self._live()
        call('db.save', [self._handle, None, values])

    def to_pandas(self):
        self._live()
        import pandas
        return pandas.DataFrame([r.to_dict() for r in self], columns=self.fields)


class _Parameters(dict):
    """The values given to a query's parameters, by name: without regard to case, with or without the brackets."""

    @staticmethod
    def _key(name):
        n = str(name).strip()
        return n[1:-1] if n.startswith('[') and n.endswith(']') else n

    def _find(self, name):
        k = self._key(name).casefold()
        return next((x for x in self if x.casefold() == k), None)

    def __getitem__(self, name):
        k = self._find(name)
        if k is None:
            raise KeyError(name)
        return dict.__getitem__(self, k)

    def __setitem__(self, name, value):
        dict.__setitem__(self, self._find(name) or self._key(name), value)

    def __contains__(self, name):
        return self._find(name) is not None


class QueryDef:
    """A saved query and the values of its parameters (as DAO's `CurrentDb.QueryDefs("q")`): `q.parameters["x"] = v`, then `q.open_recordset()`."""

    def __init__(self, source, name):
        self._db = source
        self.name = name
        self.parameters = _Parameters()

    def open_recordset(self):
        return self._db.open_recordset(self.name, dict(self.parameters) or None)


class Db:
    def open_recordset(self, source, params=None):
        return Recordset(call('db.open', [source, params]))

    def query_def(self, name):
        """The saved query `name`, to give its parameters their values before it is opened."""
        return QueryDef(self, name)

    def execute(self, sql, params=None):
        return call('db.execute', [sql, params])


db = Db()
