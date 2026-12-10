import ast


def of(source):
    try:
        tree = ast.parse(source)
    except SyntaxError as e:
        return {'exports': [], 'error': {'line': e.lineno or 1, 'col': e.offset or 0, 'message': e.msg}}
    out = []
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith('_'):
            a = node.args
            pos = a.posonlyargs + a.args
            required = len(pos) - len(a.defaults) + sum(1 for d in a.kw_defaults if d is None)   # the parameters a call must give
            out.append({'name': node.name, 'params': [p.arg for p in pos + a.kwonlyargs], 'required': required})
    return {'exports': out, 'error': None}
