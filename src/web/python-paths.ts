// Replaces src/shared/python/paths.ts in the web build (vite.web.config.ts alias): the Python files are the page's own origin, not bc-app://.
export const APP_SCHEME = 'bc-app';
export const APP_ORIGIN = location.origin;
export const PYTHON_BASE_URL = `${location.origin}/python/`;
