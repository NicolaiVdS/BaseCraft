"""Runtime of the Python that BaseCraft makes from imported VBA (`from basecraft import vba`).

Null is None, Empty is `EMPTY`, a missing Optional argument is `MISSING`. Built-ins of the expression library that are
not written here go through the host verb `expr.call` (module `__getattr__`).
"""
import contextlib
import datetime
import re

from ._bridge import call
from ._markers import EMPTY, MISSING
from .data import RecordsetClosed

_EPOCH = datetime.datetime(1899, 12, 30)
EMPTY_DATE = _EPOCH  # a Date variable that was never set (serial 0)


class VbaError(Exception):
    def __init__(self, number, description='', source=''):
        super().__init__(description)
        self.number, self.description, self.source = number, description, source


_CODES = ((ZeroDivisionError, 11), (OverflowError, 6), (KeyError, 9), (IndexError, 9), (TypeError, 13), (ValueError, 13), (RecordsetClosed, 91))


class _Err:
    def __init__(self):
        self.clear()

    def clear(self):
        self.number, self.description, self.source = 0, '', ''

    def set(self, exc):
        if isinstance(exc, VbaError):
            self.number, self.description, self.source = exc.number, exc.description, exc.source
        else:
            self.number = next((n for t, n in _CODES if isinstance(exc, t)), 5)
            self.description, self.source = str(exc), ''


err = _Err()


@contextlib.contextmanager
def resume_next():
    """`On Error Resume Next`: swallows Exception only; KeyboardInterrupt (the host's stop) passes."""
    try:
        yield
    except Exception as e:
        err.set(e)


# ---- value helpers ----

_NUM = re.compile(r'^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$')


def _parse(x):
    if not _NUM.match(x):
        return None
    f = float(x)
    return int(f) if f.is_integer() and re.fullmatch(r'\s*[-+]?\d+\s*', x) else f


def _serial(d):
    return (d - _EPOCH).total_seconds() / 86400


def _n(x):
    """A value as a number (VBA coercion); raises type mismatch (13)."""
    if isinstance(x, bool):
        return -1 if x else 0
    if isinstance(x, (int, float)):
        return x
    if x is EMPTY:
        return 0
    if isinstance(x, datetime.date):
        return _serial(x if isinstance(x, datetime.datetime) else datetime.datetime(x.year, x.month, x.day))
    if isinstance(x, str):
        v = _parse(x)
        if v is not None:
            return v
    raise VbaError(13, 'Type mismatch')


def _long(x):
    return round(_n(x))  # banker's rounding, like CLng


def _host(name, args):
    """A host built-in call: EMPTY goes as the library's Empty, trailing MISSING arguments are not passed (a middle one is Null)."""
    args = list(args)
    while args and args[-1] is MISSING:
        args.pop()
    return call('expr.call', [name, [{'$empty': True} if a is EMPTY else None if a is MISSING else a for a in args]])


def s(x):
    if x is None or x is EMPTY or x is MISSING:
        return ''
    if isinstance(x, bool):
        return 'True' if x else 'False'
    if isinstance(x, str):
        return x
    if isinstance(x, int):
        return str(x)
    return _host('CStr', [x])


# ---- coercion to a declared type (ruling R24): VBA converts on assignment to a typed variable / Function result ----

def _no_null(x):
    if x is None:
        raise VbaError(94, 'Invalid use of Null')


def to_str(x):
    _no_null(x)
    return s(x)


_RANGES = {'byte': (0, 255), 'integer': (-32768, 32767), 'long': (-2 ** 31, 2 ** 31 - 1), 'longlong': (-2 ** 63, 2 ** 63 - 1)}


def to_num(x, kind=None):
    """`kind`: 'byte' / 'integer' / 'long' / 'longlong' round (banker's) and check the range; any other leaves the number as is."""
    _no_null(x)
    v = _n(x)
    if kind in _RANGES:
        v = round(v)
        lo, hi = _RANGES[kind]
        if not lo <= v <= hi:
            raise VbaError(6, 'Overflow')
    return v


def to_bool(x):
    _no_null(x)
    return False if x is EMPTY else true(x)


def to_date(x):
    _no_null(x)
    if x is EMPTY:
        return EMPTY_DATE
    if isinstance(x, datetime.datetime):
        return x
    if isinstance(x, datetime.date):
        return datetime.datetime(x.year, x.month, x.day)
    if isinstance(x, str) and _parse(x) is None:
        return _host('CDate', [x])
    return _EPOCH + datetime.timedelta(days=_n(x))


# ---- comparison ----

def _cmp(a, b, binary):
    if a is None or b is None:
        return None
    if a is EMPTY:
        a = '' if isinstance(b, str) else 0
    if b is EMPTY:
        b = '' if isinstance(a, str) else 0
    if isinstance(a, str) and isinstance(b, str):
        if not binary:
            a, b = a.casefold(), b.casefold()
    elif isinstance(a, str) or isinstance(b, str):
        text, other = (a, b) if isinstance(a, str) else (b, a)
        v = _parse(text)
        if v is None:
            return 1 if text is a else -1  # a number is less than any non-numeric text
        else:
            a, b = (v, _n(other)) if text is a else (_n(other), v)
    elif not (isinstance(a, datetime.date) and isinstance(b, datetime.date)):
        a, b = _n(a), _n(b)
    return (a > b) - (a < b)


def _rel(test):
    def f(a, b, binary=False):
        c = _cmp(a, b, binary)
        return None if c is None else test(c)
    return f


eq = _rel(lambda c: c == 0)
ne = _rel(lambda c: c != 0)
lt = _rel(lambda c: c < 0)
le = _rel(lambda c: c <= 0)
gt = _rel(lambda c: c > 0)
ge = _rel(lambda c: c >= 0)


def true(x):
    if x is None:
        return False
    if isinstance(x, str):
        v = _parse(x)
        if v is not None:
            return v != 0
        if x.strip().casefold() in ('true', 'false'):
            return x.strip().casefold() == 'true'
        raise VbaError(13, 'Type mismatch')
    if isinstance(x, datetime.date):
        return x != (_EPOCH if isinstance(x, datetime.datetime) else _EPOCH.date())
    return bool(x)


# ---- logic ----

def _bits(x):
    return -1 if x is True else 0 if x is False else _long(x)


def _logic(a, b, op):
    r = op(_bits(a), _bits(b))
    return bool(r) if isinstance(a, bool) and isinstance(b, bool) else r


def and_(a, b):
    if a is None or b is None:
        other = b if a is None else a
        return (False if isinstance(other, bool) else 0) if other is not None and _bits(other) == 0 else None
    return _logic(a, b, lambda x, y: x & y)


def or_(a, b):
    if a is None or b is None:
        other = b if a is None else a
        return True if other is True else -1 if other is not None and _bits(other) == -1 else None
    return _logic(a, b, lambda x, y: x | y)


def xor_(a, b):
    return None if a is None or b is None else _logic(a, b, lambda x, y: x ^ y)


def not_(x):
    if x is None:
        return None
    return (not x) if isinstance(x, bool) else ~_long(x)


# ---- arithmetic ----

def _arith(a, b, op):
    if a is None or b is None:
        return None
    da, db = isinstance(a, datetime.datetime), isinstance(b, datetime.datetime)
    r = op(_n(a), _n(b))
    if da and not db and op in (_add, _sub):
        return _EPOCH + datetime.timedelta(days=r)
    if db and not da and op is _add:
        return _EPOCH + datetime.timedelta(days=r)
    return r


def _add(x, y): return x + y
def _sub(x, y): return x - y
def _mul(x, y): return x * y


def add(a, b):
    if isinstance(a, str) and isinstance(b, str):
        return a + b
    if isinstance(a, str) and b is EMPTY:
        return a
    if isinstance(b, str) and a is EMPTY:
        return b
    return _arith(a, b, _add)


def sub(a, b): return _arith(a, b, _sub)
def mul(a, b): return _arith(a, b, _mul)


def div(a, b):
    if a is None or b is None:
        return None
    try:
        return _n(a) / _n(b)
    except ZeroDivisionError:
        raise VbaError(11, 'Division by zero') from None


def _trunc_div(a, b):
    a, b = _long(a), _long(b)
    if b == 0:
        raise VbaError(11, 'Division by zero')
    return a, b


def idiv(a, b):
    if a is None or b is None:
        return None
    a, b = _trunc_div(a, b)
    q = abs(a) // abs(b)
    return q if (a < 0) == (b < 0) else -q


def mod(a, b):
    if a is None or b is None:
        return None
    a, b = _trunc_div(a, b)
    r = abs(a) % abs(b)
    return -r if a < 0 else r


# ---- text and value built-ins that need no host ----

def Nz(v, d=EMPTY):
    return d if v is None else v


def IIf(c, a, b):
    return a if true(c) else b


def IsNull(v): return v is None
def IsEmpty(v): return v is EMPTY
def IsMissing(v): return v is MISSING
CStr = s


def _count(n):
    n = _long(n)
    if n < 0:
        raise VbaError(5, 'Invalid procedure call or argument')
    return n


def Len(x): return None if x is None else len(s(x))
def Left(x, n): return None if x is None else s(x)[:_count(n)]
def Right(x, n): return None if x is None else s(x)[len(s(x)) - min(_count(n), len(s(x))):]
def Trim(x): return None if x is None else s(x).strip(' ')
def LTrim(x): return None if x is None else s(x).lstrip(' ')
def RTrim(x): return None if x is None else s(x).rstrip(' ')
def LCase(x): return None if x is None else s(x).lower()
def UCase(x): return None if x is None else s(x).upper()


def Mid(x, start, length=None):
    if x is None:
        return None
    start = _long(start)
    if start < 1:
        raise VbaError(5, 'Invalid procedure call or argument')
    return s(x)[start - 1:] if length is None else s(x)[start - 1:start - 1 + _count(length)]


def Replace(x, find, rep, start=1, count=-1, compare=0):
    """Replace(expr, find, replace [, start [, count [, compare]]]): binary unless compare = 1; the result starts at `start`."""
    if x is None or find is None or rep is None:
        return None
    start, count = _long(start), _long(count)
    if start < 1 or count < -1:
        raise VbaError(5, 'Invalid procedure call or argument')
    text, find, rep = s(x)[start - 1:], s(find), s(rep)
    if find == '' or count == 0:
        return text
    flags = re.I if compare is not MISSING and compare is not None and _long(compare) == 1 else 0
    return re.sub(re.escape(find), lambda _: rep, text, count=max(count, 0), flags=flags)


def InStr(*a):
    """InStr([start,] s1, s2 [, compare]): compare 0 = binary, 1 = text, omitted = text (Option Compare Database)."""
    if len(a) not in (2, 3, 4):
        raise VbaError(5, 'Invalid procedure call or argument')
    start, (a1, a2, *cmp) = (1, a) if len(a) == 2 else (_long(a[0]), a[1:])
    binary = bool(cmp) and cmp[0] is not MISSING and _long(cmp[0]) == 0
    if start < 1:
        raise VbaError(5, 'Invalid procedure call or argument')
    if a1 is None or a2 is None:
        return None
    t1, t2 = s(a1), s(a2)
    if not binary:
        t1, t2 = t1.casefold(), t2.casefold()
    if t2 == '':
        return start if start <= len(t1) else 0
    return t1.find(t2, start - 1) + 1  # find is -1 when absent: 0


_VAL = re.compile(r'^[+-]?\d*\.?\d*(?:e[+-]?\d+)?', re.I)


def Val(x):
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return x
    try:
        return float(_VAL.match(re.sub(r'[ \t\r\n]', '', s(x))).group(0))
    except ValueError:
        return 0.0


def now(): return _host('Now', [])
def date(): return _host('Date', [])
def time(): return _host('Time', [])
Now, Date, Time = now, date, time


# ---- domain aggregates ----

# The host runs them as the expression engine does (one implementation: a control's DLookup and this one are the same call).
def DLookup(expr, domain, criteria=MISSING): return _host('DLookup', [expr, domain, criteria])
def DCount(expr, domain, criteria=MISSING): return _host('DCount', [expr, domain, criteria])
def DSum(expr, domain, criteria=MISSING): return _host('DSum', [expr, domain, criteria])
def DMax(expr, domain, criteria=MISSING): return _host('DMax', [expr, domain, criteria])
def DMin(expr, domain, criteria=MISSING): return _host('DMin', [expr, domain, criteria])
def DAvg(expr, domain, criteria=MISSING): return _host('DAvg', [expr, domain, criteria])
def DFirst(expr, domain, criteria=MISSING): return _host('DFirst', [expr, domain, criteria])
def DLast(expr, domain, criteria=MISSING): return _host('DLast', [expr, domain, criteria])


# ---- Collection ----

class Collection:
    def __init__(self):
        self._items = []  # [casefolded key or None, item]

    def _find(self, i):
        if isinstance(i, str):
            k = i.casefold()
            for n, (key, _) in enumerate(self._items):
                if key == k:
                    return n
            raise VbaError(5, 'Invalid procedure call or argument')
        n = _long(i) - 1
        if not 0 <= n < len(self._items):
            raise VbaError(9, 'Subscript out of range')
        return n

    def Add(self, item, key=None, before=None, after=None):
        k = None if key is None else str(key).casefold()
        if k is not None and any(x == k for x, _ in self._items):
            raise VbaError(457, 'This key is already associated with an element of this collection')
        if before is not None and after is not None:
            raise VbaError(5, 'Invalid procedure call or argument')
        at = len(self._items) if before is None and after is None else self._find(before) if after is None else self._find(after) + 1
        self._items.insert(at, [k, item])

    def Item(self, i):
        return self._items[self._find(i)][1]

    @property
    def Count(self):
        return len(self._items)

    def Remove(self, i):
        del self._items[self._find(i)]

    def __iter__(self):
        return iter([x for _, x in self._items])

    def __len__(self):
        return len(self._items)


# ---- arrays (Python lists, first index 0) and the text built-ins that go with them ----

def Array(*items):
    return list(items)


def _one_dim(dim):
    if dim is not MISSING and _long(dim) != 1:
        raise VbaError(9, 'Subscript out of range')


def UBound(a, dim=1):
    """Last index of the array: -1 when it has no element."""
    _one_dim(dim)
    return len(a) - 1


def LBound(a, dim=1):
    _one_dim(dim)
    len(a)
    return 0


def preserve(a, count, default):
    """`ReDim Preserve a(count - 1)`: the first `count` elements of `a`, filled up with `default`."""
    n = _long(count)
    if n < 0:
        raise VbaError(9, 'Subscript out of range')
    return (list(a) + [default] * (n - len(a)))[:n]


def Split(text, delimiter=' ', limit=-1, compare=0):
    """Split(text [, delimiter [, limit [, compare]]]): an empty text gives an array without element; compare 1 ignores case."""
    _no_null(text)
    t, d = s(text), ' ' if delimiter is MISSING else s(delimiter)
    n = -1 if limit is MISSING else _long(limit)
    if t == '' or n == 0:
        return []
    if d == '':
        return [t]
    flags = re.I if compare is not MISSING and compare is not None and _long(compare) == 1 else 0
    return re.split(re.escape(d), t, maxsplit=max(n - 1, 0), flags=flags)


def Join(a, delimiter=' '):
    return (' ' if delimiter is MISSING else s(delimiter)).join(s(x) for x in a)


def InStrRev(text, find, start=-1, compare=MISSING):
    """InStrRev(text, find [, start [, compare]]): compare 0 = binary, 1 = text, omitted = text (Option Compare Database), as InStr."""
    if text is None or find is None:
        return None
    t1, t2 = s(text), s(find)
    at = len(t1) if start is MISSING or _long(start) == -1 else _long(start)
    if at < 1 and at != len(t1):
        raise VbaError(5, 'Invalid procedure call or argument')
    if not (compare is not MISSING and _long(compare) == 0):
        t1, t2 = t1.casefold(), t2.casefold()
    if t1 == '' or at > len(t1):
        return 0
    if t2 == '':
        return at
    return t1.rfind(t2, 0, at) + 1  # rfind is -1 when absent: 0


def Asc(text):
    """Code of the first character, in the Windows code page when it has one there (as Access gives it)."""
    _no_null(text)
    t = s(text)
    if t == '':
        raise VbaError(5, 'Invalid procedure call or argument')
    try:
        return t[0].encode('cp1252')[0]
    except UnicodeEncodeError:
        return ord(t[0])


def Chr(code):
    n = _long(code)
    if not 0 <= n <= 255:
        raise VbaError(5, 'Invalid procedure call or argument')
    try:
        return bytes([n]).decode('cp1252')
    except UnicodeDecodeError:
        return chr(n)


# ---- the expression library's other built-ins (kept equal to FUNCTION_TABLE in src/shared/expr/catalog.ts by vba.test.ts) ----

_LIBRARY = ('IIf Nz IsNull IsNumeric IsDate IsEmpty IsError IsMissing IsObject Switch Choose Len Left Right Mid Trim LTrim RTrim '
            'UCase LCase InStr Replace Space String StrComp Format InStrRev StrReverse StrConv Chr ChrW Asc AscB AscW Hex Oct LenB '
            'Partition FormatNumber FormatCurrency FormatPercent FormatDateTime Round Int Fix Abs Sgn Sqr Exp Log Sin Cos Tan Atn '
            'Rnd Val CStr Str CInt CLng CDbl CCur CDate CBool CSng CByte CVar TypeName RGB QBColor VarType Date Time Now Year '
            'Month Day Hour Minute Second Weekday DateAdd DateDiff DatePart DateValue TimeValue Timer MonthName WeekdayName '
            'DateSerial TimeSerial Pmt IPmt PPmt NPer Rate FV PV SLN SYD DDB Sum Avg Count Min Max First Last StDev StDevP Var '
            'VarP DLookup DCount DSum DAvg DMin DMax DFirst DLast DStDev DStDevP DVar DVarP').split()
_BY_FOLD = {n.casefold(): n for n in _LIBRARY}


def __getattr__(name):
    n = _BY_FOLD.get(name.casefold())
    if n is None or name.startswith('_'):
        raise AttributeError(name)
    return lambda *a: _host(n, a)
