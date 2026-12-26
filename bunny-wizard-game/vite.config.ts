import { defineConfig } from 'vitest/config';
import { wgsl } from './tools/wgsl.mjs';

const allowedHosts = ['.ts.net', 'scylla'];

export default defineConfig({
  plugins: [wgsl()],
  server: { host: true, port: 5290, strictPort: true, allowedHosts },
  preview: { host: true, port: 4290, strictPort: true, allowedHosts },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
