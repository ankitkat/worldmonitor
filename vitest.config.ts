import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

// Standalone from vite.config.ts: unit tests need only the `@/` alias, not the
// PWA/variant/brotli build plugins. Node-based tests in tests/*.test.mjs and
// tests/*.test.mts keep running under `npm run test:data`.
export default defineConfig({
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
  },
});
