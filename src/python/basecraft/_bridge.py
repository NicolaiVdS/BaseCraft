"""Bridge to the host.

Convention (Task 6 adapts): `_bc_bridge.call(method, args)` receives `args` as a plain JS
array built with JSON.parse (so None -> null, str() fallback for non-JSON values) and returns
any JS value; the reply is read back through JSON.stringify (null/undefined -> None).
"""
import datetime
import json
import math

import js
from _bc_bridge import call as _call
from pyodide.ffi import JsException

from ._markers import EMPTY, MISSING
from .errors import BaseCraftError, make  # noqa: F401

_FMT = '%Y-%m-%d %H:%M:%S'


class Bookmark(int):
    """A record's number as read: an int for scripts that print or compare it, and the table and the moment it was read at, so the host
    can follow the record if its key (its number) was changed since."""

    def __new__(cls, n, seq, table):
        o = super().__new__(cls, n)
        o.seq, o.table = seq, table
        return o


def _clean(v):
    if isinstance(v, Bookmark):
        return {'$bm': int(v), 'seq': v.seq, 'table': v.table}
    if v is EMPTY or v is MISSING:  # Null on the host side: Access writes Null for Empty; expr.call gets $empty (vba._host)
        return None
    # json.dumps emits NaN/Infinity (JSON.parse rejects) and raises on non-str keys
    if isinstance(v, float) and not math.isfinite(v):
        return str(v)
    if isinstance(v, datetime.datetime):
        return {'$date': v.strftime(_FMT)}
    if isinstance(v, datetime.date):
        return {'$date': v.strftime('%Y-%m-%d') + ' 00:00:00'}
    if type(v).__module__ == 'numpy' and hasattr(v, 'item'):
        return _clean(v.item())  # numpy scalar (no import numpy here)
    if isinstance(v, dict):
        out = {}
        for k, x in v.items():
            k = k if isinstance(k, str) else str(k)
            if k in out:
                raise TypeError(f'dict keys collide after conversion to text: {k!r}')
            out[k] = _clean(x)
        return out
    if isinstance(v, (list, tuple)):
        return [_clean(x) for x in v]
    return v


def _decode(v):
    if isinstance(v, dict):
        if '$bm' in v:
            return Bookmark(v['$bm'], v['seq'], v['table'])
        if len(v) == 1 and '$date' in v:
            return datetime.datetime.strptime(v['$date'], _FMT)
        return {k: _decode(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_decode(x) for x in v]
    return v


EPOCH = [0]   # moves at every call that may change data: a recordset's cached row is read again after it
_WRITES = {'db.save', 'db.delete', 'db.execute', 'db.trans', 'form.set', 'form.do', 'form.prop.set', 'docmd.run', 'control.call', 'report.set', 'db.attachmentSave'}


def call(method, args):
    r = _call_raw(method, args)
    if method in _WRITES:
        EPOCH[0] += 1
    return r


def _call_raw(method, args):
    payload = js.JSON.parse(json.dumps(_clean(args), default=str))
    try:
        reply = _call(method, payload)
    except JsException as e:
        err = getattr(e, 'js_error', e)
        if getattr(err, 'name', None) == 'BridgeCallError':
            num = getattr(err, 'number', None)
            raise make(str(err.message), str(err.code), None if num is None else int(num)) from None
        raise
    if reply is None:
        return None
    text = js.JSON.stringify(reply)
    return None if text is None else _decode(json.loads(text))
