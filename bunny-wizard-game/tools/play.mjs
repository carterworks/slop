/**
 * Plays the game in a real browser with the clock held still between moves.
 *   node tools/play.mjs '<javascript>' [folder for pictures]
 * The code runs in Node with `wizard(expression)`, `step(seconds, ...keys)`, `shot(name)`, `log(x)` and `page`.
 */
import { mkdirSync } from 'node:fs';
import { open } from './browser.mjs';

const [code = "await step(1); await shot('start'); log(await wizard('state()'))", out = 'shots'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const { page, errors, close } = await open({ query: '?agent' });
const wizard = (expression) => page.evaluate(`wizard.${expression}`);
const step = (seconds, ...keys) => wizard(`step(${seconds}, ${JSON.stringify(keys)})`);
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const log = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x));
try {
  await page.waitForFunction(() => window.wizard && !document.querySelector('.title button').disabled, null, { timeout: 60000 });
  const AsyncFunction = (async () => {}).constructor;
  await new AsyncFunction('wizard', 'step', 'shot', 'log', 'page', code)(wizard, step, shot, log, page);
} catch (e) {
  console.error(String(e.stack ?? e).slice(0, 1500));
  process.exitCode = 1;
}
if (errors.length) {
  console.error('The page complained:\n' + [...new Set(errors)].join('\n').slice(0, 4000));
  process.exitCode = 1;
}
await close();
