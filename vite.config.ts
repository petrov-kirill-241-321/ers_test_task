import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('./client', import.meta.url)),
  esbuild: { jsx: "automatic" },
  server: { host: 'localhost', port: 5173, strictPort: true, proxy: { '/api': { target: 'http://127.0.0.1:3000' } } },
  build: { outDir: fileURLToPath(new URL('./dist/client', import.meta.url)), emptyOutDir: true },
});
