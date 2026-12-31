import { bindings, defineConfig } from 'cf/config';
import { readFileSync } from 'node:fs';

const { name, db, digest } = JSON.parse(readFileSync('.private/config.json', 'utf8'));
if (!name || !db || !/^[a-f0-9]{64}$/.test(digest)) throw Error('Run npm run setup first');
export default defineConfig({
  worker: {
    name,
    compatibilityDate: '2026-12-17',
    entrypoint: './api/worker.js',
    workersDev: true,
    previewUrls: false,
    assets: { runWorkerFirst: ['/api/*'] },
    env: { DB: bindings.d1({ id: db, name }), AUTH_DIGEST: bindings.text(digest) },
  },
});
