import { defineConfig } from 'vitest/config';
// Los tests de punta a punta comparten una sola DB: archivos en serie.
export default defineConfig({ test: { fileParallelism: false } });
