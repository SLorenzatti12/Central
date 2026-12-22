import { defineConfig } from 'vitest/config';
// Los tests comparten una sola DB: archivos en serie.
export default defineConfig({ test: { fileParallelism: false } });
