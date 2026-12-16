import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// UI dev server proxies /api to `flowtrack serve` (see `npm run dev`).
export default defineConfig({
  root: 'ui',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../dist/ui', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4321' } },
});
