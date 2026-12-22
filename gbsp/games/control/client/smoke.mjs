// Check of the built client in a real browser against canned, made-up hub replies: no game, no hub.
// Run it with `pnpm smoke`; the harness's header says how to pick the browser and keep screenshots.
import { checkFrame, start, until } from "@gbsp/frame/smoke";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const stamp = ({ hoursAgo, ...save }) => (hoursAgo === undefined ? save : { ...save, savedAt: new Date(Date.now() - hoursAgo * 3600e3).toISOString() });
const fixture = (name) => JSON.parse(readFileSync(join(import.meta.dirname, "smoke", name), "utf8"));
const full = { saves: fixture("saves.json").saves.map(stamp) };
const found = stamp(fixture("collectibles.json"));
const checkpoint = { ...found, slot: 2, savedAt: full.saves[1].savedAt, found: 3, categories: [{ ...found.categories[0], found: 1 }, ...found.categories.slice(1)] };
const titles = found.categories.flatMap((c) => c.groups.flatMap((g) => g.missing));

let saves = { status: 200, body: full };
let bySlot = { 0: found, 2: checkpoint };
let failure = null;

const { page, hub, stop } = await start({
  dist: join(import.meta.dirname, "dist"),
  // A zone far from UTC, so that a time shown in UTC would be on another day.
  env: { TZ: "Asia/Tokyo", LANG: "en_US.UTF-8" },
  handle: (url) => {
    if (url.pathname === "/saves") return saves;
    if (url.pathname !== "/collectibles") return;
    if (failure) return failure;
    const body = bySlot[url.searchParams.get("slot") ?? "0"];
    return body ? { body } : { status: 404, body: { error: "no such save" } };
  },
});

const fail = (message) => {
  throw new Error(message);
};
const head = (name) => `[...document.querySelectorAll('button[data-part=item-head]')].find((b) => b.querySelector('[data-part=item-name]').textContent === ${JSON.stringify(name)})`;
const toggle = (name) => page.run(`${head(name)}.click()`);
const opened = () => page.run("[...document.querySelectorAll('[data-part=collections-section] > [data-part=collection] > [data-part=item] > [aria-expanded=true] [data-part=item-name]')].map((n) => n.textContent).join()");
const spoils = async () => {
  const html = await page.run("document.documentElement.outerHTML");
  return titles.filter((t) => html.includes(t));
};
const spoiling = () => page.run("document.querySelector('[data-part=switch]').getAttribute('aria-checked')");
const reload = async (what) => {
  await page.reload();
  await until(what, page.shows("12 / 20"));
};
const choose = async (id) => {
  await page.click("[data-part=save]");
  await until("the list of saves", () => page.run("document.querySelector('[data-part=saves]')?.hasAttribute('data-open')"));
  await page.click(`[data-part=save-row][data-save="${id}"]`);
};

try {
  await page.size(412, 915);
  await until("the collectibles", page.shows("Continue", "saved 3 hours ago", "Last save", "12 / 20", "8 left", "Archives", "4 / 9 · 5 left", "Postcards", "6 / 6 · all found", "Wax Cylinders", "2 / 5 · 3 left"));
  await checkFrame({ page, hub }, { page: "collections" });

  const names = await page.run("[...document.querySelectorAll('[data-part=collections-section] > [data-part=collection] > [data-part=item] > [data-part=item-head] [data-part=item-name]')].map((n) => n.textContent).join()");
  if (names !== "Archives,Postcards,Wax Cylinders") fail(`the categories are ${names}`);
  if (await page.shows("Field Notes")()) fail("a closed category shows its groups");
  if ((await spoiling()) !== "false") fail("the names of what is missing are on by default");
  await toggle("Archives");
  await toggle("Wax Cylinders");
  await until("the groups without titles", page.shows("Field Notes", "1 / 4 · 3 left", "Ledgers", "3 / 5 · 2 left", "Spools", "0 / 3 · 3 left"));
  if ((await spoils()).length) fail(`titles of what is missing are in the page while off: ${await spoils()}`);
  const questionnaires = await page.run("(() => { const g = [...document.querySelectorAll('[data-part=item] [data-part=item]')].find((g) => g.textContent.includes('Questionnaires')); return JSON.stringify([g.innerText.toLowerCase(), g.querySelectorAll('[data-part=member]').length, g.hasAttribute('data-done')]); })()");
  if (questionnaires !== JSON.stringify(["questionnaires\n2 / 2 · all found", 0, true])) fail(`a complete group is not one finished line: ${questionnaires}`);
  const [ink, paper] = await page.run(`[getComputedStyle(${head("Archives")}.querySelector('[data-part=item-count]')).color, getComputedStyle(${head("Archives")}).backgroundColor]`);
  if (ink === paper) fail(`an open category's count is the colour of its background: ${ink}`);
  await until("the spoiler warning", page.shows("Show names of what's missing", "May spoil the story"));
  const height = await page.run("document.querySelector('[data-part=spoilers]').getBoundingClientRect().height");
  if (height < 44) fail(`the control for titles is ${height} px tall`);
  await page.shot("titles-off");

  await page.run("document.querySelector('[data-part=switch]').focus()");
  await page.key(" ");
  await until("titles after the keyboard", page.shows("A Note About the Kettle Mender", "Weather Log", "Ledger Twelve", "Tape Gamma"));
  if ((await spoils()).length !== titles.length) fail("some titles are still missing with the names on");
  await page.shot("titles-on");
  await page.size(360, 740);
  await sleep(300);
  await page.sideways();
  const long = await page.run("(() => { const li = [...document.querySelectorAll('[data-part=member]')].find((l) => l.textContent.startsWith('Inventory')); return [li.scrollWidth - li.clientWidth, li.clientHeight]; })()");
  if (long[0] > 0 || long[1] < 55) fail(`a long title does not wrap: ${long}`);
  await page.shot("narrow");
  await page.size(768, 1024);
  await sleep(300);
  await page.sideways();
  await page.size(1280, 800);
  await sleep(300);
  await page.sideways();
  const [total, section] = await page.run("['[data-part=collections-total]', '[data-part=collections-section]'].map((s) => document.querySelector(s).getBoundingClientRect().toJSON())");
  if (!(section.left >= total.right && section.top < total.bottom)) fail("the categories are not beside the totals when wide");
  await page.shot("wide");
  await page.size(412, 915);

  await reload("the page after a reload with the names on");
  if ((await spoiling()) !== "true") fail("the names were not remembered as on");
  await toggle("Archives");
  await until("titles after a reload", page.shows("Weather Log"));
  await page.click("[data-part=switch]");
  await until("titles gone", async () => (await spoils()).length === 0);
  await reload("the page after a reload with the names off");
  if ((await spoiling()) !== "false" || (await spoils()).length) fail("the names came back after a reload with them off");

  await page.send("Page.enable");
  const blocked = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error('blocked'); };" });
  await reload("the page with storage blocked");
  if ((await page.run("(() => { try { localStorage.getItem('x'); return false; } catch { return true; } })()")) !== true) fail("storage was not blocked");
  await page.click("[data-part=switch]");
  await toggle("Archives");
  await until("titles with storage blocked", page.shows("Weather Log"));
  await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: blocked.identifier });
  await reload("the page with storage back");
  await toggle("Archives");

  await page.click("[data-part=save]");
  await until("the list of saves", () => page.run("document.querySelector('[data-part=saves]')?.hasAttribute('data-open')"));
  const rows = await page.run("[...document.querySelectorAll('[data-part=save-row]')].map((r) => [r.dataset.save, r.innerText])");
  if (rows.map(([id]) => id).join() !== "0,1,2" || rows.map(([, text]) => text.split("\n")[0]).join() !== "Continue,Mission Select 1,Mission Select 2") fail(`the list of saves offers ${JSON.stringify(rows)}`);
  if (!rows[1][1].includes("Mar 2, 2026")) fail(`a checkpoint's time is not in the browser's zone: ${rows[1][1]}`);
  await page.key("Escape");
  await until("the list closed", async () => !(await page.run("document.querySelector('[data-part=saves]')?.checkVisibility()")));

  hub.requests.length = 0;
  await choose(2);
  await until("the checkpoint's collectibles", page.shows("Mission Select 2", "saved 8 days ago", "3 / 20", "1 / 9"));
  if (!hub.requests.includes("/collectibles?slot=2")) fail(`choosing Mission Select 2 asked for ${hub.requests}`);
  if ((await opened()) !== "Archives") fail(`choosing a save changed which categories are open: ${await opened()}`);
  await page.shot("checkpoint");

  // Collectibles change only with a save, so a poll asks again only when the list of saves says so.
  const archives = found.categories[0];
  const notes = { ...archives.groups[0], found: 2, missing: archives.groups[0].missing.filter((t) => t !== "Weather Log") };
  bySlot = { ...bySlot, 0: { ...found, found: 13, categories: [{ ...archives, found: 5, groups: [notes, archives.groups[1]] }, ...found.categories.slice(1)] } };
  saves = { status: 200, body: { saves: [{ ...full.saves[0], savedAt: new Date(Date.now() - 60e3).toISOString() }, ...full.saves.slice(1)] } };
  await page.refetch();
  await sleep(300);
  if (!(await page.shows("3 / 20")())) fail("a poll went back to the Continue save");
  await choose(0);
  await until("the next save's collectibles", page.shows("Continue", "saved 1 minute ago", "13 / 20", "2 / 4 · 2 left"));
  if ((await opened()) !== "Archives") fail(`a new save changed which categories are open: ${await opened()}`);

  failure = { status: 503, body: { error: "the game's collectible tables could not be read" } };
  saves = { status: 200, body: { saves: [{ ...full.saves[0], savedAt: new Date().toISOString() }, ...full.saves.slice(1)] } };
  await page.refetch();
  await until("the busy notice", page.shows("The hub cannot read Control right now: the game's collectible tables could not be read.", "Showing the last result"));
  await until("the last collectibles kept", page.shows("13 / 20"));
  failure = null;
  await page.click("[data-part=check]");
  await until("the notice gone after the hub recovered", async () => !(await page.shows("cannot read Control")()));

  await choose(2);
  await until("the checkpoint again", page.shows("3 / 20"));
  saves = { status: 200, body: { saves: [full.saves[0]] } };
  bySlot = { 0: found };
  await page.refetch();
  await until("the Continue save after the checkpoint went, with no list to choose from", async () => (await page.shows("Continue", "12 / 20")()) && (await page.run("!document.querySelector('[data-part=save]') && !!document.querySelector('[data-part=save-name]')")));

  saves = { status: 503, body: { error: "Control has no save yet" } };
  failure = { status: 503, body: { error: "Control has no save yet" } };
  await page.reload();
  await until("the 503 sentence on a fresh page", page.shows("The hub cannot read Control right now: Control has no save yet."));
  if (await page.run("!!document.querySelector('[data-part=collections]')")) fail("a fresh page with a 503 shows collectibles");
  saves = { status: 500, body: { error: "the game plugin failed" } };
  await page.refetch();
  await until("the 500 sentence", page.shows("The hub says: the game plugin failed."));

  saves = { status: 200, body: full };
  bySlot = { 0: found, 2: checkpoint };
  failure = null;
  await page.run("Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })");
  hub.requests.length = 0;
  await page.refetch();
  await sleep(300);
  if (hub.requests.length) fail(`the page asked the hub while hidden: ${hub.requests}`);
  await page.run("Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })");
  await page.refetch();
  await until("the collectibles after the page is shown again", page.shows("3 / 20"));

  page.clean();
  console.log("ok: the frame's checks, counts and how old the save is, categories in order and closed, no missing titles in the page by default, groups as counts, a complete group is one finished line, the spoiler switch is labelled and 44 px tall, the keyboard turns titles on, long titles wrap at 360, no sideways scroll at 360, 768 and 1280, totals beside the categories when wide, titles remembered on and off across reloads, works with storage blocked, the list of saves in order with local times, choosing a checkpoint asks for its slot and keeps open categories, a poll keeps the chosen save, a new save is fetched again, busy hub keeps the collectibles, a vanished checkpoint falls back to Continue and one save has no list, 503 and 500 sentences, no asking while hidden");
} finally {
  stop();
}
