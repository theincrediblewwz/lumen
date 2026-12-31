import { bindings, defineConfig } from 'cf/config';
import { readFileSync } from 'node:fs';

const { name, db, digest } = JSON.parse(readFileSync('.private/config.json', 'utf8'));
if (!name || !db || !/^[a-f0-9]{64}$/.test(digest)) throw Error('Run npm run setup first');
// A second hostname is a second worker, never a second inbox.
const alias = process.env.LUMEN_INBOX_ALIAS;
if (alias && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(alias)) throw Error('Invalid worker alias');
export default defineConfig({
  worker: {
    name: alias || name,
    compatibilityDate: '2026-12-17',
    entrypoint: './api/worker.js',
    workersDev: true,
    previewUrls: false,
    assets: { runWorkerFirst: ['/api/*'] },
    env: { DB: bindings.d1({ id: db, name }), AUTH_DIGEST: bindings.text(digest) },
  },
});
