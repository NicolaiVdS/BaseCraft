"""Recordsets over the bridge (R8): rows are read 1000 at a time."""
import base64
import contextlib
import datetime
from collections import namedtuple

from ._bridge import EPOCH, call
from .errors import BaseCraftError, fail

PAGE = 1000


class RecordsetClosed(BaseCraftError):
    """Access to a recordset after its Close (VBA error 91, mapped in vba.py)."""


def _closed_error():
    from ._bridge import call
    r = call('error.text', ['recordsetClosed', '']) or {'text': 'recordsetClosed', 'number': None}
    raise RecordsetClosed(r['text'], 'recordsetClosed', r['number'])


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


# DAO's recordset types, by the words a script may use (the dbOpen constants 1, 2, 4, 8 too)
TYPES = {'table': 'table', 'dynaset': 'dynaset', 'snapshot': 'snapshot', 'forward_only': 'forward_only', 'forwardonly': 'forward_only',
         1: 'table', 2: 'dynaset', 4: 'snapshot', 8: 'forward_only'}
FieldInfo = namedtuple('FieldInfo', 'name type dao_type size')   # type: BaseCraft's field type; dao_type, size: DAO's Field.Type and Field.Size


def _type_of(value, default):
    if value is None:
        return default
    key = value.lower().replace('-', '_').replace(' ', '_') if isinstance(value, str) else value
    if key not in TYPES:
        fail('badArgument|choice', f'type: {value}|table, dynaset, snapshot, forward_only')
    return TYPES[key]


def _lit(v):
    """A value as the criteria text of an Access expression."""
    if v is None:
        return 'Null'
    if isinstance(v, bool):
        return 'True' if v else 'False'
    if isinstance(v, datetime.datetime):
        return v.strftime('#%m/%d/%Y %H:%M:%S#')
    if isinstance(v, datetime.date):
        return v.strftime('#%m/%d/%Y#')
    if isinstance(v, (int, float)):
        return repr(v)
    return '"' + str(v).replace('"', '""') + '"'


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


class _IntMark(int):   # a bookmark: valid in the recordset it came from and its clones, as in DAO (another recordset: error 3159)
    family = None


class _StrMark(str):
    family = None


class Recordset:
    filter = None   # DAO's Filter and Sort: used by the recordset that open_recordset() then opens
    sort = None

    def __init__(self, info, form=None, follow=False, source=None, params=None, type=None, opts=None):
        # form: the open form this recordset reads (starts at its current record); follow: every move sets the form's bookmark
        # source, params: what it was opened from (open_recordset() and clone() open it again); type: 'table', 'dynaset', 'snapshot' or 'forward_only'
        self._handle = info['handle']
        self._fields = [f['name'] for f in info['fields']]
        self._types = {f['name']: f['type'] for f in info['fields']}
        self._defs = [FieldInfo(f['name'], f['type'], f.get('daoType'), f.get('size')) for f in info['fields']]
        self._updatable = info['updatable']
        self._src, self._params, self._opts = source, params, opts  # opts: the filter and sort it was opened with (a clone has the same records)
        self._kind = _type_of(type, 'table' if info.get('kind') == 'table' and form is None else 'dynaset')
        if self._kind == 'table' and (info.get('kind') != 'table' or form is not None):
            fail('tableNeedsTable')
        if self._kind in ('snapshot', 'forward_only'):
            self._updatable = False
        if self._kind == 'dynaset' and form is None:
            call('db.keyset', [self._handle])   # DAO's dynaset keeps the keys of its records: the host keeps the list from the first write on
        self._index = None
        self._last_mod = None
        self._total = info['total']
        self._closed = False
        # DAO cursor (separate from `for row in rs`): position, current row, pending edit values (None: not editing)
        self._pos, self._cur, self._edit, self._new, self._deleted, self._fresh = 0, None, None, False, False, False
        self._family = object()  # the bookmarks it gives are valid in it and its clones
        self._lost_edit = False  # an Edit was tried on the record this recordset deleted
        self._ghost_add = False  # a record was added while the current one was a deleted one (a dynaset): DAO then has no bookmark for the cursor
        self._touched, self._gone, self._gone_ids = False, None, set()  # touched: a delete or an add happened (an empty recordset is then no longer BOF and EOF at once); gone: the bookmark of the deleted record
        self._no_match = False
        self._form, self._follow = form, follow
        if form is not None:  # starts at the form's current record (none: the first row)
            mark = call('form.prop.get', [form, 'bookmark'])
            i = None if mark is None else call('db.find', [self._handle, None, mark])
            if i is not None:
                self._pos = i

    def _live(self):
        if self._closed:  # nothing cached is returned after close: the host handle is gone
            _closed_error()

    @property
    def fields(self):
        self._live()
        return self._fields

    @property
    def field_defs(self):
        """Each field's `name`, BaseCraft `type`, DAO's `dao_type` (dbLong 4, dbText 10...) and `size`, as DAO's Field.Type and Field.Size."""
        self._live()
        return list(self._defs)

    @property
    def type(self):
        """'table', 'dynaset', 'snapshot' or 'forward_only' (DAO's Type)."""
        self._live()
        return self._kind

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
        self._take(call('db.page', [self._handle, self._pos, 1]) if 0 <= self._pos < self._total else {'rows': []})

    def _take(self, page):  # the current record, from a page read at the cursor's position
        before = self._total
        if 'total' in page:
            self._total = page['total']
        if page.get('frozen'):  # the host holds the records' list (a key was changed): records gone passed over
            if not page['rows'] and 0 < self._total <= self._pos < before:  # the last records were gone: the last one that is left
                self._pos = self._total - 1
                return self._load()
        self._cur = Row(self, dict(zip(self.fields, page['rows'][0])), page['rowids'][0]) if page['rows'] else None
        self._fresh = True
        self._stamp = EPOCH[0]

    def _ensure(self):  # the first row is read on first use, so a loop with `for row in rs` costs nothing more
        self._live()
        if not self._fresh:
            self._load()

    def _go(self, pos):
        self._live()
        if self._edit is not None:
            fail('editOpen')
        if self._kind == 'forward_only' and pos < self._pos:
            fail('forwardOnly')
        self._pos, self._deleted, self._ghost_add, self._lost_edit = max(-1, min(pos, self._total)), False, False, False
        self._load()
        if self._follow and self._cur is not None:  # past either end (EOF/BOF) the form stays on the last/first record, as in Access
            call('form.prop.set', [self._form, 'bookmark', self._cur._rowid])

    def _sync(self):
        """Something was written since the current row was read: read it again, and follow the record by its number when it moved (a record removed
        before it) or is gone (removed by another recordset, a query or a form: the cursor then stays on it as on a deleted record)."""
        if self._edit is not None or self._stamp == EPOCH[0]:
            return
        if self._cur is None:
            if self._kind == 'table' and self._total:   # a table follows its index live: at an end it sees the records added meanwhile (a dynaset does not)
                at_end = not self._deleted and self._pos >= self._total
                self._total = call('db.page', [self._handle, 0, 1])['total']
                if at_end:
                    self._pos = self._total   # still at EOF
                self._stamp = EPOCH[0]
            return
        old = self._cur._rowid
        self._load()
        if old is None or (self._cur is not None and self._cur._rowid == old):
            return
        i = call('db.find', [self._handle, None, old])
        if i is None:
            self._cur, self._deleted, self._gone = None, 'other', old
            self._gone_ids.add(old)
            self._pos = min(self._pos, self._total)
        else:
            self._pos = i
            self._load()

    @property
    def eof(self):
        self._ensure()
        self._sync()
        return not self._deleted and ((self._total == 0 and not self._touched) or (self._cur is None and self._pos >= self._total))

    @property
    def bof(self):
        self._ensure()
        self._sync()
        return not self._deleted and ((self._total == 0 and not self._touched) or (self._cur is None and self._pos < 0))

    @property
    def record_count(self):
        """The number of records, always exact (DAO's counts only the records a query's recordset has reached, 1 right after opening: here code that loops
        over `range(rs.record_count)` or does `move_last()` first gets the same number). `len(rs)` is the same."""
        self._live()
        return self._total

    def _movable(self, at_end=False, at_start=False, strict=False):
        self._ensure()
        self._sync()
        if self._total == 0:
            self._total = call('db.page', [self._handle, 0, 1])['total']   # another recordset, a query or a form may have added records
            if self._total and not self._touched:   # records came from elsewhere into an empty recordset: it starts before the first
                self._pos, self._cur = -1, None
        if self._deleted and not (strict and self._total == 0):
            return   # a move off a record just deleted is fine, even when it was the last one
        if at_start and self._total == 0 and self._touched:
            return   # DAO: MovePrevious at the EOF of an emptied recordset is no error: it is BOF and EOF at once
        if self._total == 0 or (at_end and self.eof) or (at_start and self.bof):
            fail('noRecords')   # DAO: a move on an empty recordset, or one more step past an end, is error 3021

    def _emptied(self):  # DAO: MoveFirst / MoveLast on a recordset whose last record was just deleted is no error: it is BOF and EOF at once
        self._ensure()
        self._sync()
        if self._deleted and self._total == 0:
            self._deleted, self._touched = False, False
            return True

    def move_first(self):
        if self._emptied():
            return
        self._movable(strict=True)
        self._go(0)

    def move_last(self):
        if self._emptied():
            return
        self._movable(strict=True)
        self._go(self._total - 1)

    def move(self, n):
        """Moves `n` records from the current one (negative: back); past an end the recordset is at EOF or BOF."""
        n = int(n)
        self._ensure()
        self._sync()
        if self._deleted == 'lost':   # DAO: after a refused bookmark the cursor is at the end of the records without being at EOF
            if n:
                self._go(self._total if n > 0 else self._total + n)
            return
        if self._deleted and self._total == 0 and n:   # the only record was just deleted: a move goes past the end it was at (EOF, or BOF), no error
            self._go(0 if n > 0 else -1)
            return
        self._movable(strict=True)
        if not self._deleted and ((self.bof and n <= 0) or (self.eof and n >= 0)):
            fail('noRecords')   # DAO: from BOF only a forward Move works, from EOF only a backward one (3021)
        if self._deleted:   # DAO counts the record that followed the deleted one as the first step
            if n:
                self._go(self._pos + n - 1 if n > 0 else self._pos + n)
        else:
            self._go(self._pos + n)

    @property
    def absolute_position(self):
        """The current record's place from 0, -1 at BOF or EOF; set it to move there."""
        self._ensure()
        return self._pos if self._cur is not None and 0 <= self._pos < self._total else -1

    @absolute_position.setter
    def absolute_position(self, n):
        self._go(int(n))

    def move_next(self):
        self._ensure()
        if self._total == 0 and not self._deleted and self._touched and self._pos < 0:   # BOF of an emptied recordset: both, no error
            self._touched = False
            return
        if self._deleted == 'lost':
            self._go(self._total)
            return
        self._movable(at_end=True)
        self._go(self._total if self._deleted and self._lost_edit else self._pos if self._deleted else self._pos + 1)  # after delete(), the next row has taken the position

    def move_previous(self):
        if self._deleted == 'lost':
            self._go(self._total - 1)
            return
        self._movable(at_start=True)
        if self._total == 0 and not self._deleted:
            self._touched = False
            return
        self._go(self._pos - 1)

    def _find(self, criteria, how):
        self._live()
        self._ensure()
        self._sync()
        if (self._deleted == 'lost' or (self._cur is None and not self._deleted)) and how in ('next', 'previous'):
            self._no_match = True   # DAO: FindNext and FindPrevious need a current record
            return
        if self._deleted:   # between the record before and the one that followed the deleted record
            at = self._pos - 1 if how == 'next' else self._pos
        else:
            at = self._pos if self._cur is not None else (-1 if self._pos < 0 else self._total)
        i = call('db.find', [self._handle, str(criteria), None, at, how])
        self._no_match = i is None
        if i is not None:
            self._go(i)

    def find_first(self, criteria):
        """Moves to the first record (from the start) for which the criteria (a filter expression, `[Id] = 2`) is true; else `no_match` is True and the cursor stays."""
        self._find(criteria, 'first')

    def find_next(self, criteria):
        """The next record after the current one that meets the criteria; none: `no_match` is True and the cursor stays."""
        self._find(criteria, 'next')

    def find_previous(self, criteria):
        """The nearest record before the current one that meets the criteria; none: `no_match` is True and the cursor stays."""
        self._find(criteria, 'previous')

    def find_last(self, criteria):
        """The last record that meets the criteria; none: `no_match` is True and the cursor stays."""
        self._find(criteria, 'last')

    @property
    def index(self):
        """A table recordset's current index (`'PrimaryKey'` or one of the table's): its records come in that order, and `seek` uses it."""
        self._live()
        return self._index

    @index.setter
    def index(self, name):
        self._live()
        if self._kind != 'table' or self._src is None:
            fail('seekNeedsIndex')
        found = next((x for x in call('db.indexes', [self._src]) if x['name'].casefold() == str(name).casefold()), None)
        if found is None:
            fail('noIndex', str(name))
        self._reopen(sort=', '.join(f"[{f['name']}]{' DESC' if f['desc'] else ''}" for f in found['fields']))
        self._index = found

    def _reopen(self, sort):
        call('db.close', [self._handle])
        self._opts = {'filter': self.filter, 'sort': sort}
        info = call('db.open', [self._src, self._params, self._opts])
        self._handle, self._total = info['handle'], info['total']
        self._pos, self._cur, self._fresh = 0, None, False

    def seek(self, op, *values):
        """On a table recordset with its `index` set: moves to the first record whose index fields compare to `values` as `op` says (`=`, `>=`, `>`,
        `<=`, `<`); `no_match` is True when there is none."""
        self._live()
        if self._index is None:
            fail('seekNeedsIndex')
        names = [f['name'] for f in self._index['fields']]
        if len(values) > len(names) or not values or any(f['desc'] for f in self._index['fields']):
            fail('seekArgs')
        op = {'==': '='}.get(op, op)
        if op not in ('=', '>=', '>', '<=', '<'):
            fail('badArgument|choice', f'comparison: {op}|=, >=, >, <=, <')
        terms = [f'[{n}] = {_lit(v)}' for n, v in zip(names, values)]
        if op == '=':
            return self.find_first(' And '.join(terms))
        cmp = op[0]  # lexicographic order over the values given: (a > x) Or (a = x And b >= y)...
        parts = []
        for i, (n, v) in enumerate(zip(names, values)):
            last = i == len(values) - 1
            parts.append(' And '.join(terms[:i] + [f'[{n}] {op if last else cmp} {_lit(v)}']))
        crit = ' Or '.join(f'({p})' for p in parts)
        self.find_first(crit) if cmp == '>' else self.find_last(crit)

    def open_recordset(self, type=None):
        """A new recordset on the same source with this recordset's `filter` and `sort` applied (as DAO: they do not change this one)."""
        self._live()
        if self._src is None:
            fail('noSource')
        # as DAO: the new recordset filters the records of this one, so an earlier filter of this recordset still holds
        before = (self._opts or {}).get('filter')
        new = self.filter
        opts = {'filter': f'({before}) And ({new})' if before and new else (new or before), 'sort': self.sort}
        return Recordset(call('db.open', [self._src, self._params, opts]), source=self._src, params=self._params, type=type or self._kind, opts=opts)

    def clone(self):
        """Another recordset on the same records with a cursor of its own (DAO's Clone); close it apart."""
        self._live()
        if self._src is None and self._form is not None:
            return Recordset(call('form.recordset', [self._form, True]), form=self._form)
        if self._src is None:
            fail('noSource')
        c = Recordset(call('db.open', [self._src, self._params, self._opts]), source=self._src, params=self._params, type=self._kind, opts=self._opts)
        c._family = self._family   # a bookmark of the clone is good in the original, and the other way
        return c

    @property
    def no_match(self):
        """True when the last find_first found no record."""
        self._live()
        return self._no_match

    @property
    def bookmark(self):
        """A value that identifies the current record: set it back (here, or on a form's `bookmark`) to return to it."""
        self._ensure()
        self._sync()
        if self._deleted == 'own' and self._ghost_add and self._kind != 'table':
            fail('noRecords')
        return self._mark(self._gone if self._deleted else self._row()._rowid)

    def _mark(self, rowid):
        if rowid is None or isinstance(rowid, bool) or not isinstance(rowid, (int, str)):
            return rowid
        if hasattr(rowid, 'seq'):   # a key that is the rowid already is a Bookmark (it follows its record): it only gets its recordset
            try:
                rowid.family = self._family
                return rowid
            except AttributeError:
                pass
        m = (_StrMark if isinstance(rowid, str) else _IntMark)(rowid)
        m.family = self._family
        return m

    @bookmark.setter
    def bookmark(self, mark):
        self._live()
        i = None if getattr(mark, 'family', self._family) is not self._family else call('db.find', [self._handle, None, mark])
        if i is None and getattr(mark, 'family', self._family) is not self._family:
            if self._cur is not None and not self._deleted:
                self._cur, self._deleted, self._gone = None, 'lost', None
            fail('badBookmark')
        if i is None:
            if mark in self._gone_ids:   # DAO: from a record, the cursor is then lost (see 'lost'); from a deleted one, on that deleted record
                if self._cur is not None and not self._deleted:
                    self._cur, self._deleted, self._gone = None, 'lost', None
                else:
                    self._cur, self._deleted, self._gone, self._pos = None, 'other', mark, min(max(self._pos, 0), self._total)
                fail('recordDeleted')
            if self._cur is not None and not self._deleted:   # DAO: a bookmark that is not this recordset's leaves no current record (still BOF or EOF at an end)
                self._cur, self._deleted, self._gone = None, 'lost', None
            fail('badBookmark')
        self._go(i)

    def _row(self):
        self._ensure()
        self._sync()   # something was written since this row was read (by this script, a form it drove, a query): the row is read again
        if self._deleted:
            fail('noRecords' if self._deleted == 'lost' or (self._deleted == 'own' and self._kind != 'table') else 'recordDeleted')   # DAO: 3021 after this recordset's Delete, 3167 when another removed the record
        if self._cur is None:
            fail('noRecords')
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
        self._ensure()
        self._sync()
        if self._deleted:
            self._known(name)
            return None   # DAO: the fields of a record just deleted read as empty
        return self._row()[name]

    def __setitem__(self, name, value):
        self._live()
        if self._edit is None:
            fail('updateWithoutEdit')
        self._edit[self._known(name)] = value

    def _writable(self):
        if self._kind in ('snapshot', 'forward_only'):
            fail('readOnlyType', self._kind.replace('_', '-'))

    def edit(self):
        self._writable()
        if self._deleted == 'own' and self._kind != 'table':
            self._lost_edit = True   # DAO: an Edit on the deleted record is refused and the next MoveNext then goes to EOF
        self._row()
        self._load()   # DAO's Edit reads the current record again: a change made since is not overwritten with the values read long ago
        if self._cur is None:
            fail('recordDeleted')
        self._edit, self._new = {}, False

    def add_new(self):
        self._live()
        self._writable()
        if self._edit is not None:
            fail('editOpen')
        self._edit, self._new = {}, True

    def update(self):
        self._live()
        if self._edit is None:
            fail('updateWithoutEdit')
        values, new = self._edit, self._new
        old = None if new else self._row()._rowid
        at = self._pos if not new and 0 <= self._pos < self._total else None   # the host answers with the record as stored, read at the cursor: the page the next line would ask for
        res = call('db.save', [self._handle, old, values, at])  # a refused change raises: the edit stays open
        self._edit, self._new = None, False
        if new and res and res.get('gone'):   # a data macro deleted the record it followed: saved, and gone
            self._last_mod = None
            return
        if new:
            self._total += 1
            if self._deleted == 'own' and self._kind != 'table':
                self._ghost_add = True
            if (self._deleted and self._kind != 'table') or (not self._deleted and self._cur is None and self._pos >= self._total - 1):   # a dynaset that lost its current record goes to EOF at the next MoveNext, a table follows its index
                self._pos = self._total   # DAO leaves the cursor where it was: at EOF it stays there (an empty recordset is then EOF only)
            self._touched = True
            self._last_mod = res['rowid'] if res else None   # DAO leaves the cursor where it was; LastModified is the new record
            return
        self._last_mod = old
        # a key that is the rowid: the host keeps the records' order (its list), the record stays where it was, under its new number
        if res and res.get('page') is not None:
            self._take(res['page'])
        else:
            self._load()
        if res and res['rowid'] != old and self._follow and self._cur is not None:
            call('form.prop.set', [self._form, 'bookmark', self._cur._rowid])

    @property
    def last_modified(self):
        """A bookmark of the record last added or updated through this recordset (`rs.bookmark = rs.last_modified` goes there)."""
        self._live()
        return self._last_mod

    def get_rows(self, n=1):
        """The next `n` records as a list of lists (in the order of `fields`), from the current one; the cursor ends on the record after the last read."""
        self._live()
        out = []
        for _ in range(int(n)):
            self._ensure()
            if self._cur is None or self._pos >= self._total:
                break
            out.append([self._cur._values[f] for f in self._fields])
            self.move_next()
        return out

    def cancel_update(self):
        self._live()
        if self._edit is None:
            self._row()   # no record: 3021, a deleted one: 3167
        self._edit, self._new = None, False

    def delete(self):
        self._writable()
        row = self._row()
        if self._edit is not None:
            fail('editOpen')
        call('db.delete', [self._handle, row._rowid])
        self._total -= 1
        self._deleted, self._cur, self._gone, self._touched, self._ghost_add, self._lost_edit = 'own', None, row._rowid, True, False, False
        self._gone_ids.add(row._rowid)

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

    @property
    def parameter_names(self):
        """The names of the parameters the query declares (or asks for)."""
        return [p['name'] for p in call('db.params', [self.name])]

    def open_recordset(self, type=None):
        return self._db.open_recordset(self.name, dict(self.parameters) or None, type)

    def execute(self, fail_on_error=True):
        """Runs an action query with the parameters given; `records_affected` then has the number of records it changed."""
        return self._db.execute(self.name, dict(self.parameters) or None, fail_on_error)

    @property
    def records_affected(self):
        return self._db.records_affected


class Db:
    records_affected = 0

    def open_recordset(self, source, params=None, type=None, filter=None, sort=None):
        """A recordset on a table, a saved query or a SELECT. `type`: 'table' (default for a table), 'dynaset' (default for a query), 'snapshot'
        (read-only) or 'forward_only' (read-only, one way); `filter` and `sort` are DAO's (`"[Qty] > 3"`, `"Name DESC"`)."""
        if params is not None and not isinstance(params, dict):
            fail('badParameters')
        opts = {'filter': filter, 'sort': sort} if (filter or sort) else None
        rs = Recordset(call('db.open', [source, params, opts]), source=source, params=params, type=type, opts=opts)
        return rs

    def query_def(self, name):
        """The saved query `name`, to give its parameters their values before it is opened."""
        return QueryDef(self, name)

    def execute(self, sql, params=None, fail_on_error=True):
        """Runs an action query (SQL text or a saved query's name) and returns the number of records it changed (also `records_affected`). With
        `fail_on_error=False` the records that fail are skipped and the others written, as DAO does without dbFailOnError; by default one
        failure undoes the whole query."""
        self.records_affected = call('db.execute', [sql, params, bool(fail_on_error)])
        return self.records_affected

    def begin_trans(self):
        """Starts a transaction (nested up to 7 levels): the writes of every window wait for commit_trans or rollback."""
        call('db.trans', ['begin'])

    def commit_trans(self):
        call('db.trans', ['commit'])

    def rollback(self):
        """Undoes the innermost transaction level (as DAO's Rollback)."""
        call('db.trans', ['rollback'])

    @contextlib.contextmanager
    def transaction(self):
        """`with db.transaction():` commits at the end of the block and rolls back when it raises. A transaction left open when the script ends,
        stops or fails is rolled back, and one open for more than a minute is rolled back for the other users' sake."""
        self.begin_trans()
        try:
            yield self
        except BaseException:
            try:
                self.rollback()
            except BaseCraftError:
                pass  # already rolled back (its time was up)
            raise
        else:
            self.commit_trans()


db = Db()
transaction = db.transaction
