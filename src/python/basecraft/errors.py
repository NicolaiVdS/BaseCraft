import traceback


class BaseCraftError(Exception):
    """A host handler failed. `.code` is the bc code (notOpen, notFound, ...), `.number` is Access's Err.Number for the same failure
    (2004 when Access has no word for it), `.description` the sentence in the user's language (also `str(e)`), `.line` the line of the
    module where it was met. Catch the subclasses below for a kind of failure: NotFoundError, InvalidArgumentError, ReadOnlyError,
    CancelledError, SaveRefusedError, TransactionError."""

    def __init__(self, message, code='Error', number=None):
        super().__init__(message)
        self.code = code
        self.number = 2004 if number is None else number

    @property
    def description(self):
        return str(self)

    @property
    def line(self):
        return describe(self)['line']


class NotFoundError(BaseCraftError):
    """An object, control, file or folder that is not there (Access 2102, 2465, 3024...)."""


class InvalidArgumentError(BaseCraftError, ValueError):
    """An argument that is not valid: a word that is not one of the known ones, a missing argument, an unfit value (Access 5, 13)."""


class ReadOnlyError(BaseCraftError):
    """A write that is refused because the field, control, recordset or database cannot be written (Access 3027)."""


class CancelledError(BaseCraftError):
    """The action was cancelled: by an event's cancel, or by the user's answer (Access 2501)."""


class SaveRefusedError(BaseCraftError):
    """A record that the rules refuse to save: validation rule, required field, duplicate key, relation..."""


class TransactionError(BaseCraftError):
    """A transaction used wrongly (commit without begin), or rolled back because it stayed open too long."""


_KINDS = {
    **dict.fromkeys(('notFound', 'notOpen', 'objectNotOpen', 'fileNotFound', 'folderMissing', 'noRecords', 'recordDeleted', 'badBookmark'), NotFoundError),
    **dict.fromkeys(('badArgument', 'badValue', 'missingArgument', 'noSuchDocmd', 'refusedDocmd', 'invalidParameter', 'missingParameter', 'unsupportedValue', 'unknownFilterField', 'tableNeedsTable', 'noSource', 'noIndex', 'seekNeedsIndex', 'seekArgs', 'badParameters', 'unsupportedStatement'), InvalidArgumentError),
    **dict.fromkeys(('readOnly', 'notUpdatable', 'readOnlyType'), ReadOnlyError),
    **dict.fromkeys(('actionCancelled', 'cancelled'), CancelledError),
    'saveRefused': SaveRefusedError,
    **dict.fromkeys(('noTransaction', 'transactionTooLong', 'transactionLost', 'transactionDepth', 'linkedNoTransaction'), TransactionError),
}


def fail(code, detail=''):
    """Raises the exception for `code` with its sentence in the user's language and Access's number, both asked of the host."""
    from ._bridge import call
    r = call('error.text', [code, detail]) or {'text': code, 'number': None}
    raise make(r['text'], code.split('|')[0], r['number'])


def make(message, code='Error', number=None):
    """The exception for a host failure: of the class that fits its code."""
    return _KINDS.get(code, BaseCraftError)(message, code, number)


_SIMPLE = (int, float, str, bool, type(None))


def _simple_locals(frame):
    """The variables of the frame where the error was met, as short texts: numbers, text, True/False, None, dates (at most 12; nothing private or large)."""
    import datetime
    out = {}
    for k, v in list(frame.f_locals.items()):
        if len(out) >= 12:
            break
        if k.startswith('_'):
            continue
        if isinstance(v, _SIMPLE + (datetime.date,)) and not (isinstance(v, str) and len(v) > 60):
            out[k] = repr(v)
    return out


def _cap(text, n):
    """An error text is shown whole up to `n` characters: a script that raises a huge text cannot flood the window."""
    return text if len(text) <= n else text[:n] + '…'


def describe(exc):
    module = line = None
    frame = None
    tb = exc.__traceback__
    while tb is not None:
        filename = tb.tb_frame.f_code.co_filename
        if filename.startswith('<module '):
            module, line, frame = filename[8:-1], tb.tb_lineno, tb.tb_frame
        elif filename == '<immediate>':   # a line typed in the Immediate window: its line number, no module
            line, frame = tb.tb_lineno, tb.tb_frame
        tb = tb.tb_next
    fname = getattr(exc, 'filename', None)
    if isinstance(exc, SyntaxError) and isinstance(fname, str) and fname.startswith('<module '):
        module, line = fname[8:-1], exc.lineno
    return {
        'type': type(exc).__name__,
        'message': _cap(str(exc), 20000),
        'module': module,
        'line': line,
        'traceback': _cap(''.join(traceback.format_exception(exc)), 60000),
        'locals': _simple_locals(frame) if frame is not None else {},
    }
