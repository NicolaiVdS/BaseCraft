"""The VBA markers Empty and missing argument, shared by vba.py and _bridge.py (no import cycle)."""


class _Marker:
    def __init__(self, name, falsy):
        self._name, self._falsy = name, falsy

    def __repr__(self):
        return self._name

    def __bool__(self):
        return not self._falsy


EMPTY = _Marker('EMPTY', True)
MISSING = _Marker('MISSING', True)
