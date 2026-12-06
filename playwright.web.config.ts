import { defineConfig } from '@playwright/test';

// The web server's e2e (G1): a real server on a published base linked to a PostgreSQL (BASECRAFT_WEB_PG_URL), driven by a browser.
// `npm run build:web` first (out-web/); the spec starts and stops the server itself.
export default defineConfig({ testDir: 'tests/e2e-web', timeout: 60000, workers: 1 });
