import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // cast: vitest 2 bundles vite 5 types, which clash with vite 6 plugin types
  plugins: [react() as never],
  server: {
    proxy: {
      '/api': { target: 'http://localhost:3000', ws: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
  test: { environment: 'jsdom', setupFiles: ['./src/setup.ts'] },
});
