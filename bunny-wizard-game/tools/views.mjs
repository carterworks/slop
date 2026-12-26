/**
 * Takes the same pictures of the valley every time, to compare one build with another.
 *   node tools/views.mjs <folder> [view ...]     every view, without names
 * Leaves <view>.png for each, all of them on sheet.png, and prints what a frame costs at each.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { open } from './browser.mjs';

const trail = Array.from({ length: 25 }, (_, i) => {
  const u = i / 24;
  const t = 0.5 - Math.sin(Math.asin(1 - 2 * u * 0.96) / 3);
  const r = i ? 13 + 115 * t : 8;
  return [Math.sin(u * 3.5) * r, Math.cos(u * 3.5) * r];
});
/** From x, z towards x, z; tilt; hour; and the height to stand at, where that is not the ground. */
const VIEWS = {
  roof: [[0.5, 2.6], [40, -200], -0.13, 8, 105.75],
  tower: [[3, 24], [0, 0], 0.12, 17.5],
  wall: [[2, 11], [0, 0], 0.1, 10],
  yard: [[9, 14], [30, 0], -0.12, 9],
  lane: [[-6, -101], [14, -95], -0.03, 9],
  lamp: [trail[9], trail[7], 0.02, 9],
  forest: [[60, 250], [20, 300], 0.06, 10],
  floor: [[60, 250], [58, 254], -0.6, 11],
  canopy: [[60, 250], [40, 280], 0.6, 11],
  river: [[-106, -150], [-125, -90], -0.1, 11],
  bank: [[-112, -140], [-118, -120], -0.35, 11],
  bog: [[-255, 262], [-300, 330], -0.05, 18.7],
  crag: [[95, 60], [0, 0], 0.3, 10],
  night: [[3, 24], [0, 0], 0.12, 22],
  front: [[0.6, 7.2], [0, 0], 0.28, 10],
  hearth: [[1.2, 1.5], [-1.3, -1.5], -0.03, 10, 100.12],
  bed: [[-1.6, 0.7], [1.7, -1], -0.12, 20, 100.12],
  door: [[0.2, -1.6], [0.1, 3], -0.05, 10, 100.12],
  stump: [[96, 214], [96, 196], 0.15, 10],
  lanterns: [[146, -247], [150, -262], 0.08, 19],
  barrow: [[-165, -255], [-176, -258], 0.02, 10],
  shrine: [[-292, 338], [-300, 330], 0.05, 12],
  gorge: [[355, 41], [344, 40], -0.05, 10],
  hollow: [[42, 461], [40, 452], 0.08, 10],
  bell: [[-63, -794], [-70, -800], 0.12, 11],
  font: [[1192, 18], [1190, 10], -0.05, 11],
  stone: null, thorns: null, heap: null, braziers: null, perch: null, glide: null,
  hero: null, back: null, wand: null, wand3: null, stag: null, strider: null, jewels: null,
};
/** Close pictures of the bunny and what he meets: from where, around the way it faces, towards what height, how wide. */
const near = (o, turn, away, up, at, fov) => wizard(`spy([${o.x + Math.sin(turn) * away}, ${o.y + up}, ${o.z + Math.cos(turn) * away}], [${o.x}, ${o.y + at}, ${o.z}], ${fov})`);
const [out = 'shots', ...names] = process.argv.slice(2);
const wanted = names.length ? names : Object.keys(VIEWS);
rmSync(`${out}/sheet.png`, { force: true });
mkdirSync(out, { recursive: true });
const { page, errors, close } = await open({ query: '?agent' });
const wizard = (e) => page.evaluate(`wizard.${e}`);
const step = (s, ...keys) => wizard(`step(${s}, ${JSON.stringify(keys)})`);
await page.waitForFunction(() => window.wizard && !document.querySelector('.title button').disabled, null, { timeout: 60000 });
await wizard('start()');
await page.addStyleTag({ content: '#ui{display:none}' });
const look = async ([x, z], to, tilt, hour, y) => {
  const put = `put(${x}, ${z}${y ? `, ${y}` : ''})`;
  await wizard(put);
  await wizard(`face(${to[0]}, ${to[1]}, ${tilt})`);
  await wizard(`game.hour = ${hour}`);
  await step(2);
  await wizard(put);
  await step(0.1);
};
for (const name of wanted) {
  if (!(name in VIEWS)) throw new Error(`No view called ${name}. There are: ${Object.keys(VIEWS).join(', ')}`);
  await wizard('spy()');
  if (VIEWS[name]) await look(...VIEWS[name]);
  else if (name === 'hero' || name === 'back') {
    await look([3, 24], [0, 0], 0, 11);
    const o = await wizard('game.pos');
    await near(o, name === 'hero' ? 3.6 : 0.75, 2.5, 1.05, 0.62, 38); await step(0.3);
  } else if (name === 'wand' || name === 'wand3') {
    await wizard(name === 'wand' ? 'wand("speed")' : 'wand("push", "heat", "light")');
    await look([3, 24], [40, 0], -0.05, name === 'wand' ? 11 : 21);
  } else if (name === 'stag' || name === 'strider') {
    const find = () => page.evaluate((stag) => {
      const { deer: [d], strider: s } = wizard.creatures;
      return stag ? { ...d.root.position, yaw: d.yaw } : { x: s.at.x, y: s.body.position.y, z: s.at.z, yaw: s.turn };
    }, name === 'stag');
    let o = await find();
    await look([o.x - 24, o.z], [o.x, o.z], 0, 11);
    o = await find();
    await (name === 'stag' ? near(o, o.yaw + 0.9, 3.6, 1.5, 1.15, 40) : near(o, o.yaw + 1.1, 36, 11, -3, 56)); await step(0.1);
  } else if (name === 'jewels') {
    const at = await page.evaluate(() => {
      const { land, items } = wizard.game;
      return items.filter((i) => i.kind === 'frost').map((i) => ({ ...i.at, slope: land.slopeAt(i.at.x, i.at.z) })).sort((a, b) => a.slope - b.slope)[0];
    });
    await look([at.x + 3, at.z + 3], [at.x, at.z], -0.3, 11);
    await near(at, 0.7, 0.8, 0.62, 0.1, 38); await step(0.1);
  }
  else if (name === 'stone') {
    const { at } = (await wizard('treasures()'))[1];
    await look([at.x + 3, at.z + 2.4], [at.x, at.z], -0.1, 9);
  } else if (name === 'glide') {
    await wizard('game.hour = 9'); await wizard('put(0, -4.5, 105.8)'); await wizard('face(60, -100, -0.12)');
    await step(0.12, 'KeyW', 'ShiftLeft'); await step(0.05, 'KeyW', 'Space'); await step(0.6, 'KeyW'); await step(0.05, 'Space'); await step(3);
  } else {
    const [t] = await wizard(`trials(${JSON.stringify(name)})`);
    if (!t) { console.log(name, 'is not out there today'); continue; }
    const at = t.at ?? t;
    await look([at.x + 5, at.z + 5], [at.x, at.z], -0.05, 10);
  }
  await page.screenshot({ path: `${out}/${name}.png` });
  const b = await wizard(`bench(${process.env.FRAMES ?? 120})`);
  console.log(name.padEnd(9), `${b.median.toFixed(1)} ms, p95 ${b.p95.toFixed(1)}, ${b.calls} calls, ${(b.triangles / 1e6).toFixed(2)}M triangles`);
}
await close();
const have = wanted.slice();
execFileSync('ffmpeg', ['-v', 'error', '-y', ...have.flatMap((n) => ['-i', `${out}/${n}.png`]), '-filter_complex',
  have.length > 1
    ? `${have.map((_, i) => `[${i}]scale=960:-1[s${i}]`).join(';')};${have.map((_, i) => `[s${i}]`).join('')}xstack=inputs=${have.length}:fill=black:layout=${have.map((_, i) => `${i % 2 ? 'w0' : 0}_${Array(i >> 1).fill('h0').join('+') || 0}`).join('|')}`
    : 'scale=1280:-1', '-frames:v', '1', `${out}/sheet.png`]);
if (errors.length) {
  console.error('The page complained:\n' + [...new Set(errors)].join('\n').slice(0, 3000));
  process.exitCode = 1;
}
