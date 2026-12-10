import de from './de.json';
import en from './en.json';
import es from './es.json';
import fr from './fr.json';
import it from './it.json';
import ja from './ja.json';
import ko from './ko.json';
import nl from './nl.json';
import pl from './pl.json';
import pt from './pt.json';
import zh from './zh.json';
import type { UiLanguage } from './index';

/** French, Spanish, Italian and Portuguese have a plural of their own for an exact number of millions (Intl's `many`). Beside a figure it reads as the
 *  other plural: a key without its `_many` takes its `_other`, instead of falling back on English (« 1000000 records exported »). */
function withMany<T extends object>(texts: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(texts)) {
    out[k] = v !== null && typeof v === 'object' ? withMany(v) : v;
    if (k.endsWith('_other')) { const many = k.replace(/_other$/, '_many'); if (!(many in texts)) out[many] = v; }
  }
  return out as T;
}

/** Typed by the English catalog; catalog.test.ts keeps the others in step (plural suffixes follow each language). */
export const catalogs = { fr: withMany(fr), en, es: withMany(es), de, it: withMany(it), pt: withMany(pt), nl, pl, ja, zh, ko } as unknown as Record<UiLanguage, typeof en>;
