import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

/** Serves the working tree and opens it in a real browser on the GPU. */
export async function open({ width = 1280, height = 720, query = '' } = {}) {
  const server = await createServer({ server: { port: 0, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
  await server.listen();
  const executablePath = process.env.CHROMIUM && existsSync(process.env.CHROMIUM) ? process.env.CHROMIUM : undefined;
  const browser = await chromium.launch({
    executablePath, channel: executablePath ? undefined : 'chrome', headless: true,
    args: ['--ignore-gpu-blocklist', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e.stack ?? e)));
  await page.goto(`${server.resolvedUrls.local[0]}${query}`);
  return { page, errors, close: async () => { await browser.close(); await server.close(); } };
}
