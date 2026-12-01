from ._bridge import call

BUTTONS = ('ok', 'ok_cancel', 'yes_no', 'yes_no_cancel', 'retry_cancel', 'abort_retry_ignore')
ICONS = (None, 'critical', 'warning', 'question', 'information')


_COUNT = {'ok': 1, 'ok_cancel': 2, 'yes_no': 2, 'yes_no_cancel': 3, 'retry_cancel': 2, 'abort_retry_ignore': 3}


def msgbox(prompt, buttons='ok', title='BaseCraft', icon=None, default=None):
    """`default`: the button (1-based, left to right) that has the focus when the box opens."""
    if buttons not in BUTTONS:
        raise ValueError(f'buttons must be one of {BUTTONS}')
    if icon not in ICONS:
        raise ValueError(f'icon must be one of {ICONS}')
    if default is not None and (isinstance(default, bool) or not isinstance(default, int) or not 1 <= default <= _COUNT[buttons]):
        raise ValueError(f'default must be a button number from 1 to {_COUNT[buttons]}')
    return call('ui.msgbox', [str(prompt), buttons, str(title), icon] + ([] if default is None else [default]))


def inputbox(prompt, title='BaseCraft', default=''):
    return call('ui.inputbox', [str(prompt), str(title), str(default)])


def eval_expr(text):
    """Evaluates a BaseCraft expression (the canonical text a macro stores) and returns its value."""
    return call('expr.eval', [str(text)])


def eval_cond(text):
    """Evaluates an expression as a macro's If condition: True only when the macro engine would take the branch."""
    return call('expr.eval', [str(text), 'bool'])


def eval_text(text):
    """Evaluates an expression and converts it to text as a macro argument is (Null gives "", numbers use the regional format)."""
    return call('expr.eval', [str(text), 'text'])
