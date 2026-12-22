import { defineConfig } from 'vitest/config';

const allowedHosts = ['.ts.net', 'scylla'];

export default defineConfig({
  server: {
    host: true,
    port: 5280,
    strictPort: true,
    allowedHosts,
  },
  preview: {
    host: true,
    port: 4280,
    strictPort: true,
    allowedHosts,
  },
  build: { target: 'es2022' },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
