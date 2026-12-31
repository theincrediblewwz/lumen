import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';
export default defineConfig({
  plugins: [cloudflare()],
  esbuild: { jsx: 'automatic' },
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    host: '127.0.0.1',
    fs: { deny: ['.env', '.env.*', '**/.private/**', '**/credentials-local/**', '*.{crt,pem}', '**/.git/**'] },
  },
  build: { sourcemap: false },
});
