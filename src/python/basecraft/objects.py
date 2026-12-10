"""Python object model over the bridge (R6, R7). Proxies keep names only; every access asks the host."""
from . import modules
from ._bridge import call

_PROPS = {'value', 'text', 'visible', 'enabled', 'locked', 'caption', 'fore_color', 'back_color', 'left', 'top', 'width', 'height', 'row_source', 'list_count', 'list_index'}
_WIRE = {'fore_color': 'foreColor', 'back_color': 'backColor', 'row_source': 'rowSource', 'list_count': 'listCount', 'list_index': 'listIndex'}
_SUB = ''  # joins a form's name and its subform controls' (Me.Sub.form): the host resolves the path


def _is_runtime(control):
    # the other properties of a form's control (list_rows, style, auto_tab…) are the host's table (runtime-props.ts): it refuses a name it does not have
    return control._k[0] == 'form'


class Control:
    def __init__(self, kind, owner, name):
        object.__setattr__(self, '_k', (kind, owner, name))

    @property
    def name(self):
        return self._k[2]

    @property
    def form(self):
        """The form a subform control shows (`me.Sub.form.Control`, `me.Sub.form.requery()`)."""
        kind, owner, name = self._k
        if kind != 'form':
            raise AttributeError('form is only on a form control')
        return Form(f'{owner}{_SUB}{name}')

    def _call(self, method, *args):
        kind, owner, name = self._k
        if kind != 'form':
            raise AttributeError(f'{method} is only on a form control')
        return call('control.call', [owner, name, method, list(args)])

    def requery(self):
        return self._call('requery')

    def set_focus(self):
        return self._call('setFocus')

    @property
    def items_selected(self):
        """The rows (0-based, ascending) picked in a list box whose Multi Select is Simple or Extended."""
        return self._call('itemsSelected')

    def selected(self, row, on=None):
        """Whether row `row` of a multi-select list box is picked; `selected(row, True)` picks it, `selected(row, False)` drops it."""
        return self._call('selected', row) if on is None else self._call('selected', row, bool(on))

    def column(self, n, row=None):
        """Column `n` (0-based, hidden ones too) of the selected row of a combo or list box, or of row `row`; None when there is none."""
        return self._call('column', n, row)

    def __call__(self, *args, **kw):
        """`form.Proc(args)`: no control but the procedure `Proc` of the form's own module, run with `me` being that form
        (VBA's `Me.Parent.Proc`, `Forms!F.Proc`)."""
        kind, owner, name = self._k
        if kind != 'form':
            raise TypeError('only a procedure of the module of a form can be called this way')
        # ponytail: the packages that module imports are not loaded here (a run under way cannot wait for them); they are once an event of that form has run
        return modules.call(call('form.module', [owner]), name, args, kw, me=owner)

    def __getattr__(self, prop):
        if prop.startswith('_') or (prop not in _PROPS and not _is_runtime(self)):
            raise AttributeError(prop)
        kind, owner, name = self._k
        if kind == 'form':
            return call('form.get', [owner, name, _WIRE.get(prop, prop)])
        if prop != 'value':
            raise AttributeError(f'{prop} can only be set on a report control')
        return call('report.get', [owner, name])

    def __setattr__(self, prop, v):
        if prop.startswith('_') or (prop not in _PROPS and not _is_runtime(self)):
            raise AttributeError(prop)
        kind, owner, name = self._k
        if prop == 'list_count':
            raise AttributeError('list_count is read-only')
        call(f'{kind}.set', [owner, name, _WIRE.get(prop, prop), v])


class _Owner:
    _kind = 'form'

    def __init__(self, name):
        self._name = name

    @property
    def name(self):
        return call('form.prop.get', [self._name, 'name']) if _SUB in self._name else self._name

    def __setattr__(self, name, v):
        if not name.startswith('_'):
            raise AttributeError(f'{name} cannot be set here: use .{name}.value = ... for a control')
        object.__setattr__(self, name, v)

    def __getitem__(self, control):
        return Control(self._kind, self._name, control)

    def __getattr__(self, control):
        if control.startswith('_'):
            raise AttributeError(control)
        return self[control]


FORM_RW = ('record_source', 'filter', 'filter_on', 'order_by', 'order_by_on', 'caption', 'data_entry', 'dirty', 'bookmark',
           'timer_interval', 'key_preview', 'recordset_type', 'filter_on_load', 'order_by_on_load')
FORM_RO = ('open_args', 'new_record')


def _form_prop(prop, writable):
    def get(self):
        return call('form.prop.get', [self._name, prop])

    def put(self, v):
        call('form.prop.set', [self._name, prop, v])

    return property(get, put if writable else None)


class Form(_Owner):
    """An open form. Its properties (`record_source`, `filter`, `caption`, `dirty`, `bookmark`…) go to the host; any other attribute name
    is a control. Setting a name that is not a form property raises: it never creates a Python attribute."""

    def __setattr__(self, name, v):
        if name.startswith('_') or name in FORM_RW:  # a data descriptor: the host is asked
            object.__setattr__(self, name, v)
        elif name in FORM_RO or name in ('name', 'recordset', 'recordset_clone', 'parent'):
            raise AttributeError(f'{name} is read-only')
        else:
            raise AttributeError(f'{name} is not a form property: use forms.F.{name}.value = ... for a control')

    @property
    def recordset(self):
        """The form's records as a Recordset bound to the form (as Access's `Me.Recordset`): it starts at the form's current record,
        and every move (`move_*`, `find_first`, `bookmark = ...`) moves the form. `for row in rs` does not (it only reads)."""
        from .data import Recordset
        return Recordset(call('form.recordset', [self._name, False]), form=self._name, follow=True)

    @property
    def recordset_clone(self):
        """A Recordset on the form's records that starts at its current record and moves on its own (the form does not follow)."""
        from .data import Recordset
        return Recordset(call('form.recordset', [self._name, True]), form=self._name)

    record_clone = recordset_clone   # the spelling of the property in the Access API (RecordsetClone)

    @property
    def parent(self):
        """The form that shows this one in a subform control (as Access's `Me.Parent`); an error for a form that is in none."""
        holder, sep, _ = self._name.rpartition(_SUB)
        if not sep:  # not an AttributeError: Python would then look for a control named `parent`
            raise RuntimeError('parent: this form is not shown in a subform control')
        return Form(holder)

    def refresh(self):
        return self._do('refresh')

    def _do(self, method, *args):
        return call('form.do', [self._name, method, list(args)])

    def requery(self, control=None):
        return self._do('requery', *([] if control is None else [control]))

    def go_to_record(self, record='next', offset=1):
        return self._do('goToRecord', record, offset)

    def go_to_control(self, name):
        return self._do('goToControl', name)

    def save_record(self):
        return self._do('saveRecord')

    def undo_record(self):
        return self._do('undoRecord')

    def delete_record(self):
        return self._do('deleteRecord')

    def refresh_record(self):
        return self._do('refreshRecord')

    def apply_filter(self, where):
        return self._do('applyFilter', where)

    def show_all_records(self):
        return self._do('showAllRecords')


for _n in FORM_RW:
    setattr(Form, _n, _form_prop(_n, True))
for _n in FORM_RO:
    setattr(Form, _n, _form_prop(_n, False))


class Section:
    def __init__(self, report):
        object.__setattr__(self, '_c', Control('report', report, ''))

    def __getattr__(self, prop):
        return getattr(self._c, prop)

    def __setattr__(self, prop, v):
        setattr(self._c, prop, v)


class Report(_Owner):
    _kind = 'report'

    @property
    def section(self):
        return Section(self._name)


class _Collection:
    """The open forms or reports, as Access's `Forms` and `Reports`: `len`, `in` (by name), `[name]` and `[number]` (0 first, in the order
    they were opened), iteration (the objects, as `For Each f In Forms`), `names()`."""
    _cls = Form
    _what = 'forms'

    def names(self):
        return list(call(f'{self._what}.list', []))

    def __getitem__(self, name):
        if isinstance(name, int) and not isinstance(name, bool):
            names = self.names()
            if not -len(names) <= name < len(names):
                raise IndexError(f'{self._what}[{name}]: only {len(names)} open')
            return self._cls(names[name])
        stored = call(f'{self._what}.name', [name])
        if stored is None:
            raise KeyError(name)
        return self._cls(stored)

    def __getattr__(self, name):
        if name.startswith('_'):
            raise AttributeError(name)
        try:
            return self[name]
        except KeyError:
            raise AttributeError(name) from None

    def __contains__(self, name):
        return call(f'{self._what}.name', [name]) is not None

    def __len__(self):
        return len(self.names())

    def __iter__(self):
        return iter([self._cls(n) for n in self.names()])


class Forms(_Collection):
    pass


class Reports(_Collection):
    _cls = Report
    _what = 'reports'


class _Me:
    def _target(self):
        if modules.held and modules.held[-1] is not None:  # in a procedure run through its form (`form.Proc()`): that form
            return Form(modules.held[-1])
        cur = call('event.current', [])
        if cur is None:
            raise RuntimeError('me is only available in a function run by an event')
        return (Form if cur['kind'] == 'form' else Report)(cur['name'])

    def __getattr__(self, name):
        if name.startswith('_'):
            raise AttributeError(name)
        return getattr(self._target(), name)

    def __getitem__(self, control):
        return self._target()[control]

    def __setattr__(self, name, value):
        if name in FORM_RW:  # me.record_source = v, me.bookmark = rs.bookmark…
            t = self._target()
            if isinstance(t, Form):
                return setattr(t, name, value)
        raise AttributeError(f'me.{name} cannot be set; use me.<Control>.value = ...')


class _Event:
    """What the running event gives its code beside Cancel, as Access's event procedures get it: event.new_data and event.response
    (On Not In List), event.response (Before Del Confirm), event.status (After Del Confirm), event.key_code and event.shift (On Key Down)."""

    def __getattr__(self, name):
        if name.startswith('_'):
            raise AttributeError(name)
        args = call('event.args', [])
        if name not in args:
            raise AttributeError(f'event.{name} is not given by this event')
        return args[name]

    def __setattr__(self, name, value):
        if not call('event.setArg', [name, value]):
            raise AttributeError(f'event.{name} cannot be set in this event')


class Screen:
    @property
    def active_form(self):
        f = call('screen.active', [])['form']
        return None if f is None else Form(f)

    @property
    def active_control(self):
        a = call('screen.active', [])
        return None if a['form'] is None or a['control'] is None else Control('form', a['form'], a['control'])


_REFUSED = {
    'cancelevent': 'docmd.cancel_event()',
    'clearmacroerror': 'try/except around the call',
    'onerror': 'try/except',
    'removealltempvars': 'tempvars.clear()',
    'removetempvar': 'del tempvars[name]',
    'runmacro': 'docmd.run_macro(name)',
    'setlocalvar': 'a Python variable',
    'settempvar': 'tempvars[name] = value',
    'setvalue': 'the control value (forms.F.C.value = v)',
    'messagebox': 'msgbox()',
    'stopallmacros': 'return or raise',
    'stopmacro': 'return or raise',
    'runcode': 'a direct call of the function',
}


class DoCmd:
    def cancel_event(self):
        call('event.cancel', [])

    def run_macro(self, name):
        call('docmd.runMacro', [name])

    def __getattr__(self, name):
        if name.startswith('_'):
            raise AttributeError(name)
        repl = _REFUSED.get(name.replace('_', '').lower())
        if repl:
            raise AttributeError(f'docmd.{name} is not available in Python: use {repl}')
        return lambda *args, **kwargs: call('docmd.run', [name, list(args), kwargs])


class TempVars:
    def __getitem__(self, name):
        return call('tempvars.get', [name])

    def __setitem__(self, name, v):
        call('tempvars.set', [name, v])

    def __delitem__(self, name):
        call('tempvars.delete', [name])

    def __contains__(self, name):
        return str(name).casefold() in [n.casefold() for n in self.keys()]

    def __len__(self):
        return len(self.keys())

    def __iter__(self):
        return iter(self.keys())

    def keys(self):
        return list(call('tempvars.names', []))

    def items(self):
        return [(n, self[n]) for n in self.keys()]

    def clear(self):
        call('tempvars.clear', [])


class _Project:
    @property
    def name(self):
        return call('app.project', [])['name']


class App:
    current_project = _Project()

    def quit(self):
        call('docmd.run', ['quit', [], {}])


forms, reports, me, screen, docmd, tempvars, app, event = Forms(), Reports(), _Me(), Screen(), DoCmd(), TempVars(), App(), _Event()
