/** The product's name before i18n loads (the window's first title). */
export const PRODUCT_NAME = 'BaseCraft';
/** The i18n key of the product's name, for what the user reads (window title, Backstage, dialogs). */
export const PRODUCT_TITLE_KEY = 'app.title';

/** A base saved for runtime (like Access's .accdr): the full application opens it in runtime mode. Same file format. */
export const RUNTIME_EXTENSION = '.basecraftr';
/** Runtime mode is per opened base: a base whose file name ends in .basecraftr. */
export const isRuntimeBase = (path: string | null | undefined): boolean => !!path && path.toLowerCase().endsWith(RUNTIME_EXTENSION);
