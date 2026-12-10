_ns = {'__name__': '__immediate__'}  # persists across modules.reset()


def run(line):
    s = line.strip()
    if s.startswith('?'):
        return str(eval(compile(s[1:].strip(), '<immediate>', 'eval'), _ns))
    exec(compile(line, '<immediate>', 'exec'), _ns)
    return ''
