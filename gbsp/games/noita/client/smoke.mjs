// Check of the built client in a real browser against canned hub replies: no game, no hub. The
// harness's header says how to pick the browser and keep screenshots. Every name, id and picture
// here is made up.
import { checkFrame, start, until } from "@gbsp/frame/smoke";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";

function png(size, rgb) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([Buffer.from(new Uint32Array([data.length]).buffer).reverse(), body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(size).fill(rgb).flat())]);
  const pixels = deflateSync(Buffer.concat(Array(size).fill(row)));
  const file = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
  return `data:image/png;base64,${file.toString("base64")}`;
}

const hidden = {
  spells: [
    { id: "FROST_LOOP", name: "Frost loop", description: "A ring of cold mist.", icon: png(16, [11, 22, 33]), type: 1, discovered: false },
    { id: "GLOOM_ORB", name: "Gloom orb", description: "A slow dark sphere.", icon: png(16, [44, 55, 66]), type: 0, discovered: false },
  ],
  perks: [
    { id: "QUICK_FEET", name: "Quick feet", description: "Run a little faster.", icon: png(16, [77, 88, 99]), discovered: false },
    { id: "LANTERN_HEART", name: "Lantern heart", description: "Glow in the dark.", icon: png(16, [12, 34, 56]), discovered: false },
    { id: "OWL_EYES", name: "Owl eyes", description: "See further at night.", icon: png(16, [65, 43, 21]), discovered: false },
  ],
};
const progress = {
  titles: { progress: "Advance", spells: "Charms" },
  spellTypes: [{ name: "Bolt", frame: png(20, [120, 40, 40]) }, { name: "Charm", frame: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>" }],
  spells: [
    { id: "EMBER_DART", name: "Ember dart", description: "A dart of embers.", icon: png(16, [250, 120, 20]), type: 0, discovered: true },
    hidden.spells[0],
    { id: "MOSS_SEED", name: "Moss seed", description: "Grows moss where it lands.", icon: png(16, [40, 200, 60]), type: 1, discovered: true },
    hidden.spells[1],
    { id: "PEBBLE_TOSS", name: "Pebble toss", description: "Throws a pebble.", icon: "data:image/png;base64,AAAA\") ; background: url(http://example.invalid/x.png", type: 0, discovered: true },
  ],
  perks: [hidden.perks[0], { id: "STONE_SKIN", name: "Stone skin", description: "Take less harm from rocks.", icon: png(16, [150, 150, 150]), discovered: true }, hidden.perks[1], hidden.perks[2]],
  unlisted: { spells: 2, perks: 0 },
  unnamed: 0,
  updated: new Date(Date.now() - 3 * 3600e3).toISOString(),
};
const offered = hidden.spells[1];
const wand = (fields) => ({ name: "", active: false, shuffle: false, spellsPerCast: 1, castDelay: 12, rechargeTime: 26, mana: 80, manaMax: 120, manaChargeSpeed: 30, capacity: 2, spread: 0, speed: 1, spells: [], ...fields });
const spell = (id, name, slot, uses = -1, mana) => ({ id, name, uses, slot, alwaysCast: false, ...(mana === undefined ? {} : { mana }) });
const player = (gold) => ({
  health: 62.5,
  maxHealth: 100,
  gold,
  x: 10,
  y: -20,
  biome: "drip hollows",
  wands: [
    wand({ name: "Test rod", active: true, capacity: 4, spells: [spell("MOSS_SEED", "Moss seed", 0, 5, 10), spell("EMBER_DART", "Ember dart", 2, -1, 5), spell("ODD_SPARK", "Odd spark", 3)] }),
    wand({ name: "Spare rod", shuffle: true, castDelay: 3, spells: [] }),
  ],
  items: [{ name: "Flask", capacity: 1500, materials: [{ name: "Murk", amount: 900 }, { name: "Glimwater", amount: 225 }] }],
  perks: [{ id: "STONE_SKIN", name: "Stone skin", description: "Stones glance off you.", count: 2 }],
  spells: [spell("PEBBLE_TOSS", "Pebble toss", 0)],
  orbs: 1,
  nearby: {
    perks: [
      { id: "STONE_SKIN", name: "Stone skin", description: "Stones glance off you." },
      { id: "EMBER_SKIN", name: "Ember skin", description: "Fire hurts less." },
    ],
    forSale: [
      // Seen in the shop though never discovered, so the page may name it here.
      { price: 120, spell: spell(offered.id, offered.name, 0, -1, 40) },
      { price: 50, spell: spell("EMBER_DART", "Ember dart", 0, -1, 5) },
      { price: 9999, wand: wand({ name: "Shop rod", capacity: 3, spells: [spell("EMBER_DART", "Ember dart", 1, -1, 5)] }) },
    ],
  },
});
let live = { frame: 840, player: player(321), run: { seconds: 3725, enemiesKilled: 14, seed: "12345" } };
// How long ago the adapter last wrote; null when it never has, so the hub sends its default and no Last-Modified.
let liveAge = 0;
let documentsDown = false;
let savesOnly = false;

const { page, hub, stop } = await start({
  dist: join(import.meta.dirname, "dist"),
  handle: (url) => {
    if (url.pathname === "/progress") return documentsDown ? { status: 503, body: { error: "Noita's install folder was not found." } } : { body: progress };
    if (url.pathname === "/live") {
      if (savesOnly) return { body: { player: null }, headers: { "GBSP-Tier": "saves" } };
      if (liveAge === null) return { body: { player: null } };
      return { body: live, headers: { "Last-Modified": new Date(Date.now() - liveAge * 1000).toUTCString() } };
    }
  },
});

const fail = (message) => {
  throw new Error(message);
};
const textOf = async (selector) => (await page.run(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.innerText).join("\\n")`)).toLowerCase();
const shows = (selector, ...needles) => async () => {
  const text = await textOf(selector);
  return needles.every((n) => text.includes(n.toLowerCase()));
};
const card = (name) => `[...document.querySelectorAll('[data-part=thing]')].find((t) => t.querySelector('[data-part=thing-name]')?.textContent.startsWith(${JSON.stringify(name)}))`;
const fact = (name, label) => page.run(`[...${card(name)}.querySelectorAll('[data-part=facts] > div')].find((d) => d.querySelector('dt').textContent === ${JSON.stringify(label)})?.querySelector('dd').textContent ?? null`);
const detail = () => page.run("!!document.querySelector('[data-part=detail]')?.checkVisibility() && document.querySelector('[data-part=detail]').hasAttribute('data-open')");
const openDetail = async (selector, ...needles) => {
  await page.click(selector);
  await until(`the detail from ${selector}`, async () => (await detail()) && (await shows("[data-part=detail]", ...needles)()));
  await sleep(100);
};
const closeDetail = async () => {
  await page.click("[data-part=detail-close]");
  await until("the detail to close", async () => !(await detail()));
};

try {
  await page.size(412, 915);
  await until("the run, live", page.shows("Noita", "updated just now", "Live", "+ 63", "$ 321"));
  await checkFrame({ page, hub }, { page: "inventory" });
  const tabs = await page.run("[...document.querySelectorAll('[data-part=tab]')].map((t) => t.textContent).join()");
  if (tabs !== "Character,Inventory,Collections") fail(`the tabs read ${tabs}`);

  await page.view("character");
  await until("the character", shows("[data-part=view]:not([hidden])", "Health", "63/100", "drip hollows", "Time", "1:02:05", "Kills", "14", "Orbs", "1"));
  const here = "[data-part=listing][data-section=here]";
  if (!(await shows(here, "Here", "Ember skin", "Fire hurts less.", "Stone skin", "Held ×2")())) fail(`the perks on offer lack one:\n${await textOf(here)}`);
  const held = await page.run("[...document.querySelectorAll('[data-part=listing][data-section=perks] [data-part=listing-row]')].map((p) => p.innerText).join('|')");
  if (!held.includes("Stones glance off you.") || !held.includes("×2")) fail(`a held perk's description or count is not shown without a tap: ${held}`);
  const icons = await page.run("[...document.querySelectorAll('[data-part=listing-icon]')].map((i) => !!i.querySelector('img')).join()");
  if (icons !== "true,false,true") fail(`the perks' icons are not drawn from the game's list: ${icons}`);
  if ((await page.run("getComputedStyle(document.querySelector('[data-part=trait][data-id=health] [data-part=bar]')).backgroundImage")).indexOf("rgb(135, 191, 28)") < 0) fail("the health bar is not the game's green");
  await page.shot("character");

  await page.view("inventory");
  await until("the inventory", shows("[data-part=inventory]", "Test rod", "$", "321"));
  const inventory = await textOf("[data-part=inventory]");
  for (const expected of ["Shuffle", "No", "Spells/Cast", "0.20 s", "0.43 s", "0.05 s", "Mana max", "120", "80 / 120", "Capacity", "Spread", "Murk", "60%", "Glimwater", "15%"]) {
    if (!inventory.includes(expected.toLowerCase())) fail(`the inventory lacks ${expected}:\n${inventory}`);
  }
  const slots = await page.run(`[...${card("Test rod")}.querySelectorAll('[data-part=slots-group]:last-child [data-part=slot]')].map((s) => [s.tagName, s.getAttribute('aria-label'), s.querySelector('.corner')?.textContent ?? '', s.querySelector('.drain')?.textContent ?? '', !!s.querySelector('img'), s.querySelector('.bare')?.textContent ?? ''])`);
  const expectedSlots = [["BUTTON", "Moss seed", "5", "10", true, ""], ["SPAN", null, "", "", false, ""], ["BUTTON", "Ember dart", "", "5", true, ""], ["BUTTON", "Odd spark", "", "", false, "Odd spark"]];
  if (JSON.stringify(slots) !== JSON.stringify(expectedSlots)) fail(`the held wand's slots are ${JSON.stringify(slots)}`);
  if ((await page.run(`${card("Spare rod")}.querySelectorAll('[data-part=slot]').length`)) !== 2) fail("the spare wand does not show its capacity of 2 slots");
  if ((await page.run("[...document.querySelectorAll('[data-part=thing][data-held]')].map((t) => t.querySelector('[data-part=thing-name]').textContent).join()")) !== "Test rod (held)") fail("the held wand is not the one marked");
  if ((await fact("Test rod", "Mana for all spells")) !== "15") fail(`the held wand's mana for all spells is ${await fact("Test rod", "Mana for all spells")}, not 15`);
  if ((await fact("Spare rod", "Mana for all spells")) !== null) fail("a wand with no spells claims a mana total");
  const sideBySide = await page.run(`(([a, b]) => a.top === b.top && b.left > a.right)([${card("Test rod")}, ${card("Spare rod")}].map((w) => w.getBoundingClientRect()))`);
  if (!sideBySide) fail("the wands are not side by side at 412 wide");
  if (!(await shows("[data-section=here]", "Here", "Gloom orb", "New", "$ 120", "Ember dart", "$ 50", "Shop rod", "$ 9999", "Not enough gold")())) fail(`what is for sale lacks something:\n${await textOf("[data-section=here]")}`);
  const sales = await page.run("[...document.querySelectorAll('[data-section=here] [data-part=thing]')].map((s) => [s.querySelector('[data-part=thing-name]').textContent, s.hasAttribute('data-dim')])");
  if (JSON.stringify(sales) !== JSON.stringify([["Gloom orbNew", false], ["Ember dart", false], ["Shop rod", true]])) fail(`the sales read ${JSON.stringify(sales)}: only an undiscovered spell is new, and only what costs more than the gold is dimmed`);
  const order = await page.run("[...document.querySelectorAll('[data-part=inventory-section] > h2')].map((h) => h.textContent).join()");
  if (order !== "Here,Wands,Items,Spells") fail(`the inventory's sections are in the order ${order}`);
  await page.shot("inventory");

  await openDetail(`[data-part=slot][aria-label="Moss seed"]`, "Moss seed", "Grows moss where it lands.", "Type", "Charm", "Mana drain", "10", "Uses left", "5");
  await page.shot("inventory-detail");
  await closeDetail();

  await page.view("collections");
  await until("the collections", shows("[data-part=collections]", "Charms", "60.0% · 3 / 5", "Perks", "25.0% · 1 / 4"));
  const counts = await page.run("[...document.querySelectorAll('[data-part=members]')].map((m) => [m.querySelectorAll('[data-part=slot]').length, m.querySelectorAll('button[data-part=slot]').length])");
  if (JSON.stringify(counts) !== "[[4,1],[5,3]]") fail(`the grids hold ${JSON.stringify(counts)} slots and discovered slots, not [[4,1],[5,3]]`);
  const grid = await page.run("[...document.querySelectorAll('[data-part=members]')[1].querySelectorAll('[data-part=slot]')].map((s) => s.getAttribute('aria-label')).join()");
  if (grid !== "Ember dart,,Moss seed,,Pebble toss") fail(`the spells are not in the game's order with gaps: ${grid}`);
  if (!(await page.shows("2 more discovered", "Last discovery 3 hours ago")())) fail("the collections lack their notes");
  await openDetail(`[data-part=members] [aria-label="Ember dart"]`, "Ember dart", "A dart of embers.", "Bolt");
  if ((await page.run("getComputedStyle(document.querySelector('[data-part=detail-name]')).textTransform")) !== "uppercase") fail("the detail's name is not uppercase");
  await page.shot("collections-detail");
  await closeDetail();
  await openDetail(`[data-part=members] [aria-label="Stone skin"]`, "Stone skin", "Take less harm from rocks.");
  const html = await page.run("document.documentElement.outerHTML");
  const grids = await page.run("[...document.querySelectorAll('[data-part=collections], [data-part=detail]')].map((e) => e.outerHTML).join('')");
  for (const entry of [...hidden.spells, ...hidden.perks]) {
    for (const secret of [entry.name, entry.description, entry.icon]) {
      if (grids.includes(secret) || (entry !== offered && html.includes(secret))) fail(`the page reveals ${secret} of an undiscovered entry`);
    }
  }
  const images = await page.run("[...document.querySelectorAll('img')].map((i) => i.getAttribute('src')).concat([...document.querySelectorAll('[style]')].map((e) => e.style.backgroundImage).filter(Boolean))");
  for (const image of images) {
    if (!/^(url\(")?data:image\/png;base64,[A-Za-z0-9+/]+={0,2}("\))?$/.test(image)) fail(`an image that is not a PNG data URL is shown: ${image}`);
  }
  if (await page.run(`!!document.querySelector('[aria-label="Pebble toss"] img')`)) fail("a spell with a bad icon still has an image");
  await closeDetail();
  await page.shot("collections");

  await page.size(1280, 800);
  for (const view of ["character", "inventory", "collections"]) {
    await page.view(view);
    await sleep(300);
    await page.sideways();
    await page.shot(`${view}-1280`);
  }
  await page.size(412, 915);

  await page.view("inventory");
  const before = hub.requests.filter((r) => r === "/live").length;
  live = { ...live, player: player(777) };
  hub.announce("live");
  await until("the announced live state", page.shows("$ 777"));
  const made = hub.requests.filter((r) => r === "/live").length - before;
  // The poll may land in the same moment, but a burst would be more.
  if (made > 2) fail(`one announcement made ${made} requests for live`);

  // page.click scrolls only as far as the nearest edge, which a long page view leaves under the head.
  await page.run("scrollTo(0, 0)");
  await openDetail(`[data-section=here] [data-part=slot][aria-label="Gloom orb"]`, "Gloom orb");
  live = { ...live, player: { ...live.player, nearby: { ...live.player.nearby, forSale: live.player.nearby.forSale.slice(1) } } };
  hub.announce("live");
  await until("the detail of a spell bought closed with it", async () => !(await detail()) && !(await page.shows("Gloom orb")()));

  await page.view("collections");
  documentsDown = true;
  await page.refetch();
  await until("the busy notice over what was last read", page.shows("Showing what was last read.", "The hub cannot read Noita right now: Noita's install folder was not found.", "60.0% · 3 / 5"));
  documentsDown = false;
  await page.refetch();
  await until("the notice gone", async () => !(await page.shows("Showing what was last read")()));
  await page.view("inventory");

  hub.down = true;
  await page.refetch();
  await until("the offline notice over the last run", page.shows("Cannot reach the hub", "Showing the last result"));
  if (!(await page.shows("Test rod", "777")())) fail("losing the hub cleared the last run shown");
  hub.down = false;
  await page.click("[data-part=check]");
  await until("the run again", async () => !(await page.shows("Cannot reach the hub")()));

  liveAge = null;
  await page.refetch();
  await until("no run without the adapter", page.shows("There is no run to follow without GBSP's adapter", "Follow your run live"));
  if (await page.run("!!document.querySelector('[data-part=age]')")) fail("the age of a file never written is shown");
  if (await page.shows("Test rod")()) fail("a run is shown though the adapter has never written");
  await page.click("[data-part=offer-trigger]");
  await until("the offer, with what the adapter gives", page.shows("every wand with its stats and spells", "gbsp adapter install noita", "Mods menu", "allow unsafe mods"));
  await page.shot("no-adapter");

  savesOnly = true;
  await page.refetch();
  await until("the player's choice of the saves tier", page.shows("You keep Noita to what the game writes", "Collections shows"));
  if (await page.run("document.querySelector('[data-part=offer]')?.checkVisibility()")) fail("the adapter is offered to a player who chose the saves tier");
  await page.shot("saves-only");
  savesOnly = false;

  liveAge = 2 * 3600;
  const older = { ...live.player };
  for (const key of ["nearby", "perks", "spells"]) delete older[key];
  older.wands = older.wands.map((w) => ({ ...w, spells: w.spells.map(({ mana, ...rest }) => rest) }));
  live = { ...live, player: { ...older, perks: [{ id: "STONE_SKIN", name: "Stone skin", count: 1 }], spells: [] } };
  await page.reload();
  await until("a run hours old from an older adapter", async () => (await page.shows("live stopped 2 hours ago", "Last save", "Test rod")()) && !(await page.shows("Mana for all spells")()) && (await page.run("!document.querySelector('[data-section=here]')")));
  await page.view("character");
  await until("a perk described from the game's list", page.shows("Take less harm from rocks."));
  await page.shot("older-adapter");

  live = { ...live, player: null };
  documentsDown = true;
  await page.reload();
  await until("no run in progress", page.shows("No run in progress"));
  await page.view("collections");
  await until("the 503 sentence", page.shows("The hub cannot read Noita right now: Noita's install folder was not found."));
  await page.shot("collections-503");

  page.clean();
  console.log("ok: the frame's checks, live run with health and gold in the status, the character with place, time, kills, orbs and perks with descriptions, perks on offer with what is held, wands side by side with stats in seconds, mana per spell and for all spells, slots by capacity and slot with uses, mana drain and a name-only slot, the held wand marked, what is for sale with new spells and gold dimming, a spell's detail with its type and uses, collections with percent and count, grids in the game's order with the undiscovered left empty and nameless, details for spells and perks, only PNG data URLs as images, no sideways scroll at 360 and 1280, an announcement fetches the run once, a detail closes with the spell bought, what was last discovered kept under a failure, offline keeps the last run, no adapter and the offer, the saves tier the player chose, a run hours old from an older adapter, no run, the 503 sentence");
} finally {
  stop();
}
