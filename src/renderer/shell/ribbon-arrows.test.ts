// Every ribbon command that drops something down shows Access's down arrow (Ribbon.tsx draws it for `popup`): a command used as the
// anchor of a RibbonPopup, or whose menu opens under it (menuAt), must say `popup`, in every tab where it appears.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RIBBON } from './ribbon-model';

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});

/** The ids written in the source: anchor="x", anchor={a ? 'x' : 'y'}, menuAt('x'). Anchors given by a variable are listed below. */
function anchorsInSource(): Set<string> {
  const ids = new Set<string>();
  for (const f of files(join(__dirname, '..'))) {
    const s = readFileSync(f, 'utf8');
    for (const m of s.matchAll(/<RibbonPopup[^>]*?anchor=(?:"(\w+)"|\{([^}]*)\})/g)) {
      if (m[1]) ids.add(m[1]);
      for (const q of (m[2] ?? '').matchAll(/'(\w+)'/g)) ids.add(q[1]);
    }
    for (const m of s.matchAll(/menuAt\('(\w+)'\)/g)) ids.add(m[1]);
  }
  return ids;
}
// the anchors that are variables: the arrange menus, layout popups and Format popups, the image galleries
const BY_VARIABLE = ['sizeSpace', 'align', 'layoutGridlines', 'controlMargins', 'controlPadding', 'anchoring',
  'objectList', 'font', 'fontSize', 'fontColor', 'backColor', 'format', 'shapeFill', 'shapeOutline', 'insertImage', 'backgroundImage'];

describe('ribbon down arrows', () => {
  it('finds the anchors written in the source', () => {
    expect(anchorsInSource().size).toBeGreaterThan(15);
  });
  it('every command used as a menu anchor has one, in every tab', () => {
    const anchors = new Set([...anchorsInSource(), ...BY_VARIABLE]);
    const without = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands.filter((c) => anchors.has(c.id) && !c.popup).map((c) => `${t.id}/${c.id}`)));
    expect(without).toEqual([]);
  });
  it('the anchors named are ribbon commands', () => {
    const known = new Set(RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands.map((c) => c.id as string))));
    expect([...anchorsInSource(), ...BY_VARIABLE].filter((id) => !known.has(id) && !['fore', 'viewMenu'].includes(id))   // a comparison's operand; the View split button, which has its own arrow
    ).toEqual([]);
  });
});
