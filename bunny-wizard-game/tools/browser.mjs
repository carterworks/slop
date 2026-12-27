import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

export const executablePath = process.env.CHROMIUM && existsSync(process.env.CHROMIUM) ? process.env.CHROMIUM : undefined;
export const FLAGS = ['--ignore-gpu-blocklist', '--use-angle=gl-egl', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--autoplay-policy=no-user-gesture-required'];

/** Serves the working tree and opens it in a real browser on the GPU. */
export async function open({ width = 1280, height = 720, query = '' } = {}) {
  const server = await createServer({ server: { port: 0, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
  await server.listen();
  const browser = await chromium.launch({
    executablePath, channel: executablePath ? undefined : 'chrome', headless: true,
    args: FLAGS,
  });
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e.stack ?? e)));
  await page.goto(`${server.resolvedUrls.local[0]}${query}`);
  /** Waits for the title's button, or for the page to break on the way there. */
  const ready = async () => {
    const until = Date.now() + 180000;
    while (!await page.evaluate(() => !!window.wizard && !document.querySelector('.title button').disabled)) {
      const broke = errors.find((e) => /^\w*Error\b/.test(e));
      if (broke || Date.now() > until) throw new Error(broke ?? 'The title never became ready.');
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  return { ready, page, errors, close: async () => { await browser.close(); await server.close(); } };
}
