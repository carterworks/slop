/**
 * Makes the sheet that every tree wears: boughs laid out from twigs and leaves scanned for Poly Haven (CC0).
 *   node tools/boughs.mjs
 * Leaves boughs.webp and boughs.data.webp in public/scans.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './browser.mjs';

const MAPS = {
  firLook: ['fir_tree_01', 'twig_diff'], firCut: ['fir_tree_01', 'twig_alpha'], firBump: ['fir_tree_01', 'twig_nor_gl'],
  leafLook: ['island_tree_01', 'leaves_diff'], leafCut: ['island_tree_01', 'leaves_alpha'], leafBump: ['island_tree_01', 'leaves_nor_gl'],
};
const fetched = await Promise.all(Object.entries(MAPS).map(async ([key, [id, map]]) => {
  const list = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  const image = Buffer.from(await (await fetch(list[map]['2k'].jpg.url)).arrayBuffer());
  return [key, `data:image/jpeg;base64,${image.toString('base64')}`];
}));
const { page, errors, close } = await open({ query: 'tools/boughs.html' });
const tmp = mkdtempSync(join(tmpdir(), 'boughs-'));
try {
  await page.waitForFunction(() => window.bake);
  const sheets = await page.evaluate((maps) => window.bake(maps), Object.fromEntries(fetched));
  for (const [i, [name, quality]] of [['boughs', '84'], ['boughs.data', '80']].entries()) {
    const png = join(tmp, `${name}.png`);
    writeFileSync(png, Buffer.from(sheets[i].split(',')[1], 'base64'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-c:v', 'libwebp', '-quality', quality, `public/scans/${name}.webp`]);
  }
} finally {
  await close();
  rmSync(tmp, { recursive: true, force: true });
}
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
