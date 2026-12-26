/**
 * Opens the built game as a player would, once with WebGPU and once without, and says what drew it.
 *   node tools/built.mjs [folder for pictures]      after `pnpm build`
 */
import { mkdirSync } from 'node:fs';
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { FLAGS, executablePath } from './browser.mjs';

const [out = 'shots'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const server = await preview({ preview: { port: 0, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
const { port } = server.httpServer.address();
let bad = false;
await Promise.all(['webgpu', 'webgl'].map(async (want) => {
  const browser = await chromium.launch({ executablePath, channel: executablePath ? undefined : 'chrome', headless: true, args: want === 'webgpu' ? FLAGS : [...FLAGS.filter((f) => !/webgpu|Vulkan/.test(f)), '--disable-features=WebGPU'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const t = Date.now();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.wizard && !document.querySelector('.title button').disabled, null, { timeout: 60000 }).catch((e) => errors.push(String(e)));
  const took = Date.now() - t;
  const drew = await page.evaluate(() => window.wizard?.drawnBy);
  await page.click('.title button');
  await page.waitForTimeout(3000);
  const frames = await page.evaluate(() => new Promise((done) => { const at = []; const tick = (now) => { at.push(now); if (at.length > 180) { const d = at.slice(1).map((x, i) => x - at[i]).sort((a, b) => a - b); done([d[90], d[171], d[179]].map((x) => +x.toFixed(1))); } else requestAnimationFrame(tick); }; requestAnimationFrame(tick); }));
  await page.screenshot({ path: `${out}/built-${want}.png` });
  console.log(`${want}: drawn by ${drew}, ready in ${(took / 1000).toFixed(1)} s, frames ${frames[0]} ms, p95 ${frames[1]}, worst ${frames[2]}${errors.length ? `\n${[...new Set(errors)].join('\n').slice(0, 1500)}` : ''}`);
  bad ||= drew !== want || errors.length > 0;
  await browser.close();
}));
await server.close();
process.exit(bad ? 1 : 0);
