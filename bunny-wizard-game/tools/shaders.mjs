/**
 * Makes WGSL of every shader in the game and packs it for the built game to read.
 *   node tools/shaders.mjs           writes public/shaders.json
 *   node tools/shaders.mjs --check   fails if that is out of date
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { open } from './browser.mjs';
import { CACHE } from './wgsl.mjs';

const OUT = new URL('../public/shaders.json', import.meta.url).pathname;
const { page, errors, ready, close } = await open({ query: '?agent' });
await ready();
if (await page.evaluate('wizard.drawnBy') !== 'webgpu') throw new Error('This browser has no WebGPU, so it cannot say which shaders are wanted.');
for (let built = 0; built < 6; built++) await page.evaluate(`wizard.rebuild(${built})`);
const names = (await page.evaluate('wizard.shaders()')).sort();
await close();
if (errors.length) throw new Error([...new Set(errors)].join('\n').slice(0, 3000));

const had = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const made = (n) => had[n] ?? readFileSync(`${CACHE}${n}.wgsl`, 'utf8');
const pack = JSON.stringify(Object.fromEntries(names.map((n) => [n, made(n)])));
if (process.argv.includes('--check')) {
  if (names.join() !== Object.keys(had).sort().join()) { console.error('public/shaders.json is out of date. Run node tools/shaders.mjs.'); process.exit(1); }
  console.log(`${names.length} shaders, all packed`);
} else {
  writeFileSync(OUT, pack);
  console.log(`${names.length} shaders, ${(pack.length / 1e6).toFixed(1)} MB`);
}
