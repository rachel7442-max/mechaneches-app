import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
  // Development only (npm run dev): the API runs on port 3000, the hot-reloading UI on 5173.
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
});
