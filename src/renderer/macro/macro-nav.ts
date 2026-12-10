// NavigateTo: the category and group of the Navigation Pane a macro names (their labels as the pane shows them, any case or accent).
import { fold, navTargets, type NavOptions } from '../../shared/nav-view';
import { i18n } from '../i18n';

/** The view options NavigateTo asks for; `bc:notFound||<text>` for a category or group the pane does not have. Blank or « All Access Objects » group: every group. */
export function navigateTo(o: NavOptions, category: string, group: string): Pick<NavOptions, 'category' | 'filterGroup'> {
  const label = (x: { key?: string; name?: string }): string => x.name ?? i18n.t(x.key!);
  const c = navTargets(o).find((x) => fold(label(x)) === fold(category) || x.id === category);
  if (!c) throw new Error(`bc:notFound||${category}`);
  const g = group.trim();
  if (!g || fold(g) === fold(i18n.t('nav.pane.allObjects'))) return { category: c.id, filterGroup: null };
  const hit = c.groups.find((x) => fold(label(x)) === fold(g) || x.id === g);
  if (!hit) throw new Error(`bc:notFound||${group}`);
  return { category: c.id, filterGroup: hit.id };
}
