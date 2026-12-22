// Check of the built client in a real browser against canned, made-up hub replies: no game, no hub.
// The harness's header says how to pick the browser and keep screenshots.
import { checkFrame, start, until } from "@gbsp/frame/smoke";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, "smoke", "progress.json"), "utf8"));
const progress = (changes = {}) => ({ body: { ...fixture, saved: new Date(Date.now() - 3.5 * 60e3).toISOString(), ...changes } });
let reply = { status: 202, body: { building: true, progress: 0.4 } };

const { page, hub, stop } = await start({
  dist: join(import.meta.dirname, "dist"),
  handle: (url) => (url.pathname === "/progress" ? reply : undefined),
});

const fail = (message, detail) => {
  throw new Error(`${message}: ${JSON.stringify(detail)}`);
};
const json = async (expression) => JSON.parse(await page.run(`JSON.stringify(${expression})`));
const done = (bar) => `${bar}.style.getPropertyValue('--frame-done')`;
const traits = () => json(`[...document.querySelectorAll('[data-part=trait]')].map((t) => ({ name: t.querySelector('[data-part=trait-name]').textContent, value: t.querySelector('[data-part=trait-value]').textContent, note: t.querySelector('[data-part=trait-note]')?.textContent, xp: t.querySelector('[data-part=trait-progress]').textContent, bar: ${done("t.querySelector('[data-part=bar]')")}, tag: t.querySelector('[data-part=trait-tag]')?.textContent, done: t.hasAttribute('data-done') }))`);

try {
  await page.size(412, 915);
  await until("the building notice", async () => (await page.shows("reading deep rock galactic's files")()) && (await page.run("document.querySelector('[data-part=progress]')?.value")) === 0.4);
  if (await page.run("!!document.querySelector('[data-part=view] [data-part=quests]')")) fail("challenges show while the hub is still reading the game", await page.text());
  await page.shot("building");

  reply = progress();
  await until("the challenges without a refetch once the reply turns 200", page.shows("Complete 4 missions as Class B"));
  if (await page.shows("reading deep rock galactic's files")()) fail("the building notice stayed", await page.text());
  if (!(await page.shows("saved 3 minutes ago", "Last save", "14h 15m played")())) fail("the saved age or the play time is wrong", await page.text());
  await checkFrame({ page, hub }, { page: "quests" });
  if ((await page.run("[...document.querySelectorAll('[data-part=tab]')].map((t) => t.textContent).join()")) !== "Quests,Character,Inventory") fail("the views are wrong", await page.text());

  await page.view("quests");
  const rows = await json(`[...document.querySelectorAll('[data-part=quest-row]')].map((r) => [r.querySelector('[data-part=quest-count] [aria-hidden]').textContent, ${done("r.querySelector('[data-part=bar]')")}, r.dataset.state, r.querySelector('[data-part=quest-line]').textContent])`);
  const expected = [["1 / 4", "25%", "active", "2,500 XP"], ["200 / 200", "100%", "done", "Complete · 1,500 XP · 1 scrip"], ["12 / 30", "40%", "active", "2,500 XP"], ["0 / 2", "0%", "active", "3,000 XP · 2 scrip"]];
  if (JSON.stringify(rows) !== JSON.stringify(expected)) fail("the challenges' counts, bars, completion or rewards are wrong", rows);
  if (!(await page.shows("Season 04: Season of Made-up Things")())) fail("the season's name is missing", await page.text());
  if (await page.run("!!document.querySelector('[data-part=quests] [data-part=pane]')")) fail("there is a pane beside challenges that open to nothing", await page.text());
  await page.shot("quests");

  await page.view("character");
  const classes = await traits();
  const want = [
    { name: "Delver", value: "6", note: "0 promotions", xp: "1,300 / 5,200 XP", bar: "25%", done: false },
    { name: "Tinker", value: "14", note: "1 promotion", xp: "300 / 6,400 XP", bar: "4.6875%", tag: "Last played", done: false },
    { name: "Bulwark", value: "30", note: "2 promotions", xp: "Max level, ready for promotion", bar: "100%", done: true },
    { name: "Pathfinder", value: "1", note: "0 promotions", xp: "0 / 2,800 XP", bar: "0%", done: false },
    { name: "Season 04", value: "37/60 of 60", xp: "2,150 / 4,300 XP", bar: "50%", done: false },
  ];
  if (JSON.stringify(classes) !== JSON.stringify(want)) fail("the classes' levels, promotions, XP, last played or the season's level are wrong", classes);
  const heard = await page.run("document.querySelector('[data-part=trait]').textContent");
  if (!heard.startsWith("Delver, level 6")) fail("a screen reader does not hear that a class's number is its level", heard);
  for (const [width, height] of [[360, 740], [412, 915], [800, 1280], [1280, 800]]) {
    await page.size(width, height);
    await until(`the ${width} wide layout`, () => page.run(`innerWidth === ${width}`));
    for (const view of ["quests", "inventory", "character"]) {
      await page.view(view);
      await until(`the ${view} view at ${width} wide`, () => page.run(`!!document.querySelector('[data-part=view] [data-part=${view}]')?.checkVisibility()`));
      await page.sideways();
    }
    const clipped = await json("[...document.querySelectorAll('[data-part=trait-name]')].filter((r) => r.scrollWidth > r.clientWidth).map((r) => r.textContent)");
    if (clipped.length) fail(`class names are cut off at ${width} wide`, clipped);
    await page.shot(`character-${width}`);
  }
  await page.size(412, 915);

  await page.view("inventory");
  if (!(await page.shows("48,210", "credits", "7", "perk points", "9", "scrip")())) fail("credits, perk points or scrip are wrong", await page.text());
  const resources = await json("[...document.querySelectorAll('[data-part=thing]')].map((t) => t.textContent)");
  if (resources.join() !== "Crystal A23,Crystal B107,Crystal C58,Grain F3,Ore D412,Ore E1,640") fail("the resources are not in the hub's order", resources);
  if (!(await page.shows("2 items in the save could not be named")())) fail("the unnamed line is missing", await page.text());
  await page.shot("inventory");

  reply = { status: 500, body: { error: "the game plugin failed" } };
  await page.refetch();
  await until("the failure notice", page.shows("The hub says: the game plugin failed.", "Showing the last result"));
  if (!(await page.shows("48,210")())) fail("a failure replaced the content already shown", await page.text());

  reply = progress({ unnamed: 0 });
  await page.refetch();
  await until("the failure notice to clear", async () => !(await page.shows("game plugin failed")()));
  await until("the unnamed line to go", async () => !(await page.shows("could not be named")()));

  reply = progress({ season: null });
  await page.refetch();
  await until("the scrip to go", async () => !(await page.shows("scrip")()));
  await page.view("character");
  await until("the season's level to go", async () => (await traits()).length === 4);
  await page.view("quests");
  await until("no season progress", page.shows("This save holds no season progress."));
  if (await page.run("!!document.querySelector('[data-part=quests]')")) fail("challenges show with no season", await page.text());

  reply = progress({ season: null, seasonUnavailable: "a made-up reason" });
  await page.refetch();
  await until("the reason the season is missing", page.shows("The season cannot be shown: a made-up reason."));
  if (await page.shows("no season progress")()) fail("a season that cannot be shown is said to be missing from the save", await page.text());

  reply = progress({ season: { ...fixture.season, challenges: [] } });
  await page.refetch();
  await until("the empty challenges with the season's name", page.shows("Season 04: Season of Made-up Things has no challenges in this save."));

  reply = { status: 503, body: { error: "the game's save was not found" } };
  await page.refetch();
  await until("the hub's sentence", page.shows("The hub cannot read Deep Rock Galactic right now: the game's save was not found."));

  page.clean();
  console.log("ok: the frame's checks, the building notice then the page fills, saved age and play time, three views, challenge counts, bars, completion and rewards with no empty pane, the season's name, classes' levels, promotions, XP, last played and maxed, the season's level, a class's level named for a screen reader, no sideways scroll in any view and no cut-off class names from 360 to 1280 wide, credits, perk points and scrip, resources in the hub's order, the unnamed line, a failure keeps what is shown and recovers, no season hides its challenges, level and scrip, a season that cannot be shown says why, a season with no challenges keeps its name, the unavailable sentence");
} finally {
  stop();
}
