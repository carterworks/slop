// Check of the built client in a real browser against canned, made-up hub replies: no game, no hub.
// Run it with `pnpm smoke`; the harness's header says how to pick the browser and keep screenshots.
import { checkFrame, start, until } from "@gbsp/frame/smoke";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";

const fixture = (name) => JSON.parse(readFileSync(join(import.meta.dirname, "smoke", name), "utf8"));
let { playthroughs } = fixture("playthroughs.json");
// Fixed when the test starts, as a save's time is until it is saved again.
const started = Date.now();
const stamp = ({ hoursAgo, ...save }) => ({ ...save, time: new Date(started - hoursAgo * 3600e3).toISOString() });
const allSaves = playthroughs.flatMap((p) => p.saves);

let log = fixture("quests.json");
log.active.push(...Array.from({ length: 25 }, (_, i) => ({ title: `Filler ${i}`, kind: "side-job", objectives: [{ text: "Wait." }] })));
const character = fixture("character.json");
let unavailable = false;

const world = { west: -2000, north: 2000, size: 4000, maxZoom: 4 };
const mapReady = (version) => ({ body: { version, tileSize: 256, ...world } });
let mapReply = { body: { version: "vtest1", tileSize: 256, ...world } };

function solidPng(width, height, rgb) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([Buffer.from(new Uint32Array([data.length]).buffer).reverse(), body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(width).fill(rgb).flat())]);
  const pixels = deflateSync(Buffer.concat(Array(height).fill(row)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
}
const tilePng = solidPng(256, 256, [60, 20, 25]);

// How long ago the adapter last wrote; null when it never has, so the hub sends its default and no Last-Modified.
let liveAge = null;
// When set, the state file was last written then and not since, as when the game has stopped.
let liveWritten = null;
let live = { player: null };
let liveBroken = false;
// The player keeps the game to the saves tier in the hub's config, so core marks every reply.
let savesOnly = false;
// An announcement waiting for the page's next connection to `events`; between them the stream
// closes at once and the page connects again soon, as it would after a dropped connection.
let announcing = false;
const announce = () => (announcing = true);

const smoke = await start({
  dist: join(import.meta.dirname, "dist"),
  handle: (url) => {
    const headers = savesOnly ? { "GBSP-Tier": "saves" } : {};
    const reply = (body, status = 200, more = {}) => ({ status, body, headers: { ...headers, ...more } });
    const save = allSaves.find((s) => s.folder === url.searchParams.get("save"));
    switch (url.pathname) {
      case "/playthroughs":
        return unavailable ? reply({ error: "the game's profile folder was not found" }, 503) : reply({ playthroughs: playthroughs.map((p) => ({ ...p, saves: p.saves.map(stamp) })) });
      case "/quests":
        return save ? reply({ save: stamp(save), quests: log }) : reply({ error: "no such save" }, 404);
      case "/character": {
        if (!save) return reply({ error: "no such save" }, 404);
        if (save.folder === "ManualSave-9") return reply({ error: `V's build cannot be read from ${save.folder}` }, 503);
        // As the hub answers without the game's tables: a fragment for a reason, and every skill the
        // save holds, unnamed, one of them with no id at all.
        const bare = [{ id: "", level: 1, experience: 0 }, ...character.skills.map(({ name, ...skill }) => skill)];
        return reply({ save: stamp(save), character: save.folder === "ManualSave-1" ? { ...character, skills: bare, trees: null, treesUnavailable: "the game's perk tables could not be read" } : character });
      }
      case "/live":
        if (liveBroken) return reply("internal error", 500);
        if (liveAge === null) return reply({ player: null });
        return reply(live, 200, { "Last-Modified": new Date(liveWritten ?? Date.now() - liveAge * 1000).toUTCString() });
      case "/events": {
        const body = `retry: 300\n\n${announcing ? "data: live\n\n" : ""}`;
        announcing = false;
        return { body, headers: { "content-type": "text/event-stream" } };
      }
      case "/map":
        return { ...mapReply, headers };
    }
    const tile = url.pathname.match(/^\/tiles\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/);
    if (tile) {
      const [, version, z, x, y] = tile;
      const known = version === mapReply.body.version && Number(z) <= world.maxZoom && Number(x) < 2 ** Number(z) && Number(y) < 2 ** Number(z);
      return known ? { body: tilePng, headers: { "content-type": "image/png" } } : { status: 404, body: "" };
    }
  },
});
const { page, hub, stop } = smoke;
const { run, shows, shot } = page;

try {
  const fail = (message) => {
    throw new Error(message);
  };
  const without = async (...needles) => {
    const text = await page.text();
    return needles.every((n) => !text.includes(n.toLowerCase()));
  };
  const row = (name) => `[...document.querySelectorAll('[data-part=quest-row]')].find((r) => r.textContent.includes(${JSON.stringify(name)}))`;
  const expanded = (name) => run(`${row(name)}?.getAttribute('aria-expanded')`);
  const chip = (name) => run(`[...document.querySelectorAll('[data-part=quest-list]')].find((c) => c.textContent.includes(${JSON.stringify(name)})).click()`);
  const choose = async (folder) => {
    // Pressed while the page is still settling after a change of size, the button misses the press.
    const at = () => run("JSON.stringify(document.querySelector('[data-part=save]').getBoundingClientRect())");
    await until("the save button to settle", async () => (await at()) === (await sleep(150), await at()));
    await page.click("[data-part=save]");
    await until("the list of saves to open", () => run("!!document.querySelector('[data-part=saves]')?.hasAttribute('data-open')"));
    await sleep(100);
    await page.click(`[data-part=save-row][data-save=${JSON.stringify(folder)}]`);
    await until(`the save ${folder}`, async () => (await run("document.querySelector('[data-part=save]')?.textContent")) === folder);
  };

  await page.size(412, 915);
  await until("the views' tabs", () => run("document.querySelectorAll('[data-part=tab]').length === 3"));
  await page.view("quests");
  await until("the quest log", shows("Lantern Run", "Cross the salt flats.", "saved 3 hours ago", "Last save"));
  for (const expected of ["Tracking", "Main job", "Side job", "Gig", "Other", "The caravan left without you."]) {
    if (!(await shows(expected)())) fail(`the journal lacks ${expected}:\n${await page.text()}`);
  }
  const first = await run("[document.querySelector('[data-part=quest-row]').textContent, document.querySelector('[data-part=quest-row]').getAttribute('aria-expanded')]");
  if (!first[0].startsWith("Lantern Run") || first[1] !== "true") fail(`the tracked quest is not first and open: ${first}`);
  await shot("default");

  await checkFrame({ page, hub }, { fill: "map", page: "quests" });
  await page.size(412, 915);
  await page.view("quests");

  await run(`${row("Paper Moons")}.click()`);
  await until("an opened row", shows("Optional", "Total 12", "Ask about the missing reels."));
  if ((await expanded("Paper Moons")) !== "true" || (await expanded("Lantern Run")) !== "false") fail("opening a row did not move the open quest to it");
  await shot("row-open");
  await run(`${row("Paper Moons")}.click()`);
  await until("a closed row", () => without("Total 12"));

  await chip("Gigs");
  await until("the gigs", async () => (await shows("Rooftop Errand")()) && (await without("Paper Moons", "Lantern Run", "Odd Job")));
  await chip("Finished");
  await until("the finished quests", async () => (await shows("Completed", "First Light", "Failed", "Missed Ferry")()) && (await without("Rooftop Errand")));
  await shot("finished");
  await chip("Jobs");
  await until("the jobs", async () => (await shows("Lantern Run", "Paper Moons")()) && (await without("Rooftop Errand", "Odd Job")));
  await chip("Active");
  await until("every active quest", shows("Rooftop Errand", "Odd Job", "Paper Moons"));

  await run(`${row("Lantern Run")}.click()`);
  await page.size(1280, 800);
  await until("the quest beside the list", async () => {
    const [list, pane] = await run("['[data-part=quest-group]', '[data-part=pane] [data-part=quest-detail]'].map((s) => document.querySelector(s)?.getBoundingClientRect().toJSON())");
    return pane && pane.left >= list.right && pane.top < list.bottom;
  });
  await shot("wide");
  await page.size(412, 915);
  await until("the quest back under its row", () => run("!!document.querySelector('[data-part=quest] [data-part=quest-detail]')"));

  await run(`${row("Paper Moons")}.click()`);
  await until("the reopened row", shows("Total 12"));
  await run("window.scrollTo(0, 400)");
  log = { ...log, active: [...log.active, { title: "Late Arrival", kind: "side-job" }] };
  // The journal is asked for again when its save is saved again.
  allSaves[0].hoursAgo = 2.9;
  await page.refetch();
  await until("the refreshed log", shows("Late Arrival"));
  const kept = JSON.stringify({ open: await expanded("Paper Moons"), y: await run("scrollY") });
  if (kept !== '{"open":"true","y":400}') fail(`a refresh lost the open quest or the scroll position: ${kept}`);

  await choose("ManualSave-1");
  await until("the other save", shows("saved 2 days ago"));
  await shot("other-save");

  unavailable = true;
  await page.refetch();
  await until("the busy notice", shows("The hub cannot read Cyberpunk 2077 right now: the game's profile folder was not found.", "showing the last result"));
  if (!(await shows("saved 2 days ago", "Lantern Run")())) fail("a busy hub replaced what was shown");
  unavailable = false;
  await page.refetch();
  await until("the notice to clear and the chosen save kept", async () => (await without("cannot read")) && (await shows("saved 2 days ago")()));

  playthroughs = [{ ...playthroughs[0], saves: playthroughs[0].saves.filter((s) => s.folder !== "ManualSave-1") }, playthroughs[1]];
  await page.refetch();
  await until("the newest save after the chosen one vanished", async () => (await run("document.querySelector('[data-part=save]')?.textContent")) === "AutoSave-2");
  playthroughs = fixture("playthroughs.json").playthroughs;
  await page.refetch();

  // The map is asked for again when the save changes.
  mapReply = { status: 503, body: { error: "the map could not be built" } };
  await choose("ManualSave-1");
  await page.view("map");
  await until("the map error", shows("the map could not be built"));
  mapReply = { status: 202, body: { building: true, progress: 0.4 } };
  await page.refetch();
  await until("the progress", async () => (await shows("reading Cyberpunk 2077's files")()) && (await run("document.querySelector('[data-part=progress]')?.value")) === 0.4);
  await shot("map-building");

  mapReply = mapReady("vtest1");
  await choose("AutoSave-2");
  const surface = () => run("document.querySelector('[data-part=map-surface]').getBoundingClientRect().toJSON()");
  const hereAt = () => run("(() => { const r = document.querySelector('[data-part=map-here]'); return r.hidden ? null : [r.getBoundingClientRect().left, r.getBoundingClientRect().top]; })()");
  const centred = async () => {
    const [box, here] = [await surface(), await hereAt()];
    return here && Math.abs(here[0] - (box.left + box.width / 2)) < 1.5;
  };
  await until("the save's place in the middle of the map", centred);
  await until("the save's place named, with its tracked quest", shows("Saved at Lantern Docks", "Tracking Lantern Run: Cross the salt flats."));
  const offer = await run("[document.querySelector('[data-part=offer]').hidden, document.querySelector('[data-part=offer-trigger]').textContent]");
  if (offer[0] || offer[1] !== "Follow V live as you play") fail(`without the adapter the live tier is not offered: ${offer}`);
  await page.click("[data-part=offer-trigger]");
  await until("the way to the live tier", shows("gbsp adapter install cyberpunk-2077", "Cyber Engine Tweaks", "On Linux, also set the launch option"));
  await page.click("[data-part=offer-trigger]");
  if ((await run("document.querySelector('[data-part=map-surface]').getAttribute('aria-label')")).includes("live")) fail("the map says it is live without the adapter");
  await shot("map");
  const versions = new Set(hub.requests.filter((p) => p.startsWith("/tiles/")).map((p) => p.split("/")[2]));
  if (versions.size !== 1 || !versions.has("vtest1")) fail(`tiles were asked for in the wrong version: ${[...versions]}`);

  savesOnly = true;
  await page.refetch();
  await until("the player's choice of the saves tier", () => run("document.querySelector('[data-part=offer]').hidden"));
  savesOnly = false;
  await page.refetch();
  await until("the live tier offered again", async () => !(await run("document.querySelector('[data-part=offer]').hidden")));

  const drag = async (dx, dy) => {
    const box = await surface();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const mouse = (type, px, py) => page.send("Input.dispatchMouseEvent", { type, x: px, y: py, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
    await mouse("mousePressed", x, y);
    for (let i = 1; i <= 5; i++) await mouse("mouseMoved", x + (dx * i) / 5, y + (dy * i) / 5);
    await mouse("mouseReleased", x + dx, y + dy);
    await sleep(100);
  };
  await drag(60, 40);
  if (await centred()) fail("a drag did not move the map");
  await page.click("[data-part=map-tool][data-recentre]");
  await until("the save's place after recentring", centred);

  mapReply = mapReady("vtest2");
  await choose("ManualSave-1");
  await until("tiles of the new version", () => hub.requests.some((p) => p.startsWith("/tiles/vtest2/")));
  await until("the other save's place in the middle", centred);
  await choose("ManualSave-9");
  await until("a save without a position", async () => (await hereAt()) === null);
  if ((await run("document.querySelector('[data-part=map-tool][data-recentre]').getAttribute('aria-label')")) !== "Show the whole map") fail("recentring names a place for a save without one");
  await shot("map-no-position");

  await choose("AutoSave-2");
  await page.view("character");
  await until("the character", shows("Attribute points", "Perk points", "Lamplighter", "312 XP", "Ferryhand", "Drifter · Rather Hard · 2h 05m played"));
  const headline = await run("[...document.querySelectorAll('[data-part=headline-item]')].map((e) => e.textContent).join()");
  if (headline !== "12 Level,9 Street cred,2 Attribute points,5 Perk points") fail(`the headline reads ${headline}`);
  const tiles = (await run("[...document.querySelectorAll('[data-part=trait]')].map((e) => e.textContent).join()")).toLowerCase();
  if (tiles !== "grit6/18 of 18,swiftness12/18 of 18,tinkering fluency5/18 of 18,book learning9/18 of 18,calm8/18 of 18,keepsake") fail(`the attribute tiles read ${tiles}`);
  const pressed = await run("[...document.querySelectorAll('[data-part=trait][aria-pressed=true]')].map((e) => e.textContent).join()");
  if (pressed !== "Swiftness12/18 of 18") fail(`the first tree with owned perks is not the one chosen: ${pressed}`);
  await until("the swiftness tree", shows("Lantern Stride", "Side Shuffle", "Requires Swiftness 13", "Joins Lantern Stride and Moth Wing", "Wayfarer", "Step 4"));
  if ((await run("getComputedStyle(document.querySelector('[data-part=step-needs]')).textTransform")) === "uppercase") fail("a step's needs are drawn in capitals");
  const perk = (name) => `[...document.querySelectorAll('[data-part=perk]')].find((e) => e.textContent.includes(${JSON.stringify(name)}))`;
  const owned = await run(`${perk("Lantern Stride")}.textContent`);
  if (!owned.includes("2/2") || !owned.includes("owned, rank 2 of 2")) fail(`an owned perk reads ${owned}`);
  const locked = await run(`[${perk("Salt Runner")}.textContent, ${perk("Salt Runner")}.closest('[data-part=step]').querySelector('[data-part=step-needs]').textContent]`);
  if (JSON.stringify(locked) !== '["Salt Runner, locked0/3","Requires Swiftness 13"]') fail(`a perk in a locked tier reads ${locked}`);
  await shot("character");

  await run(`${perk("Lantern Stride")}.click()`);
  await until("the perk's levels", shows("Stride by lantern light.", "Lanterns stay lit."));
  const levels = await run("[document.querySelectorAll('[data-part=perk-detail] [data-part=level]').length, document.querySelectorAll('[data-part=perk-detail] [data-part=level][data-have]').length]");
  if ((await run(`${perk("Lantern Stride")}.getAttribute("aria-expanded")`)) !== "true" || JSON.stringify(levels) !== "[2,2]") fail(`the open perk is not expanded or shows its levels wrongly: ${levels}`);
  await run(`${perk("Lantern Stride")}.click()`);
  await until("a closed perk", () => without("Lanterns stay lit."));

  const trait = (name) => run(`[...document.querySelectorAll('[data-part=trait]')].find((e) => e.textContent.startsWith(${JSON.stringify(name)})).click()`);
  await trait("Grit");
  await until("the grit tree", async () => (await shows("Heavy Lantern", "Long Haul")()) && (await without("Lantern Stride")));
  await trait("Keepsake");
  await until("the keepsake tree", async () => (await shows("Pier Charm", "Tide Whisper")()) && (await without("Heavy Lantern", "Wanderer", "Driftwood")));
  await trait("Swiftness");
  await until("the swiftness tree again", shows("Lantern Stride"));

  await page.size(360, 740);
  await run(`${perk("Paper Glide")}.click()`);
  await until("a perk under another open across its row", async () => (await shows("Glide on paper wings.")()) && (await run("!!document.querySelector('[data-part=twigs] > [data-part=perk-detail]')")));
  await until("the narrow layout", async () => (await page.sideways(), true));
  await page.size(1280, 800);
  await until("the perk beside the tree", async () => {
    const [tree, pane] = await run("['[data-part=tree]', '[data-part=pane] [data-part=perk-detail]'].map((s) => document.querySelector(s)?.getBoundingClientRect().toJSON())");
    return pane && pane.left >= tree.right;
  });
  await shot("character-wide");
  await page.size(412, 915);

  await choose("ManualSave-1");
  await until("the sentence for unreadable trees", async () => (await shows("The game's perk tables could not be read.", "Perk points", "saved 2 days ago")()) && (await without("undefined", "Lamplighter", "Skills")));
  await choose("ManualSave-9");
  await until("the notice for an old save", async () => (await shows("V's build cannot be read from ManualSave-9.")()) && (await without("Lamplighter", "Perk points")));
  await shot("character-old-save");
  await page.view("quests");
  await until("the journal beside an unreadable build", async () => (await shows("Lantern Run")()) && (await without("V's build cannot be read")));
  await choose("AutoSave-2");

  await page.view("map");
  await until("the save's place before the adapter writes", centred);
  const quest = "An Uncommonly Long Made-Up Errand Across Every Rooftop Of The Lantern District";
  const objective = "Carry all 123456 paper lanterns to the far end of the pier before the tide turns.";
  const player = { x: 100, y: 450, z: 30, heading: 90 };
  live = {
    player,
    tracked: { quest, objective, current: 123456, total: 654321, targets: [{ x: 100, y: 550, z: 30 }, { x: 1900, y: 1000, z: 0 }] },
    waypoint: { x: 40, y: 410, z: 0 },
  };
  liveAge = 1;
  const liveAsked = () => hub.requests.filter((p) => p === "/live").length;
  const asked = liveAsked();
  announce();
  await until("an announcement to fetch the live state", async () => liveAsked() > asked);
  const listed = () => hub.requests.filter((p) => p === "/playthroughs").length;
  const [lists, lives] = [listed(), liveAsked()];
  for (let i = 0; i < 3; i++) {
    const was = liveAsked();
    announce();
    await until("another announcement", async () => liveAsked() > was);
  }
  if (listed() - lists > 1) fail(`announcements of the live state fetched the saves again: ${listed() - lists} times for ${liveAsked() - lives}`);
  await until("the live tier", async () => (await shows(quest, objective, "123456 / 654321", "100 m", "updated just now")()) && (await run("document.querySelector('[data-part=tier]').dataset.tier")) === "live");
  const tierLook = await run("(() => { const t = document.querySelector('[data-part=tier]'); return [getComputedStyle(t).textTransform, getComputedStyle(t, '::before').content]; })()");
  if (tierLook[0] !== "uppercase" || tierLook[1] === "none") fail(`the live tier is not drawn as the game's: ${tierLook}`);
  await until("V in the middle of the map", async () => (await centred()) && (await run("document.querySelector('[data-part=map-here-entry]')?.textContent")) === "V");
  if (!(await run("document.querySelector('[data-part=map-surface]').getAttribute('aria-label')")).includes("live")) fail("the live map does not say so");
  unavailable = true;
  await page.reload();
  await until("V live on the map while the saves cannot be found", async () => (await shows("The hub cannot read Cyberpunk 2077 right now: the game's profile folder was not found.", "updated just now")()) && (await run("document.querySelector('[data-part=map-here-entry]')?.textContent")) === "V" && (await without("no saves yet")));
  unavailable = false;
  await page.refetch();
  await until("the saves back beside V", async () => (await without("cannot read")) && (await run("!!document.querySelector('[data-part=save], [data-part=save-name]')")));
  if ((await run("getComputedStyle(document.querySelector('[data-part=map-here]'), '::after').rotate")) !== "90deg") fail("V does not face east");
  // Yellow above V for the target due north, red below and left for the pin to the south-west.
  const marks = () =>
    run(`(() => {
      const c = document.querySelector('[data-part=map-marks]'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, r = devicePixelRatio;
      const h = document.querySelector('[data-part=map-here]').getBoundingClientRect(), s = c.getBoundingClientRect();
      const [hx, hy] = [(h.left - s.left) * r, (h.top - s.top) * r];
      const out = { above: 0, belowLeft: 0 };
      for (let i = 0; i < d.length; i += 4) {
        const [x, y] = [(i / 4) % c.width, Math.floor(i / 4 / c.width)];
        if (d[i] > 240 && d[i + 1] > 200 && d[i + 2] < 90 && Math.abs(x - hx) < 20 * r && y < hy) out.above++;
        if (d[i] > 240 && d[i + 1] < 120 && d[i + 2] < 110 && x < hx && y > hy) out.belowLeft++;
      }
      return out;
    })()`);
  await until("the objective's target and the pin", async () => {
    const m = await marks();
    return m.above > 20 && m.belowLeft > 20;
  });
  const legend = (await run("document.querySelector('[data-part=map-legend]').innerText")).replace(/\s+/g, " ").toLowerCase();
  if (!legend.includes("v") || !legend.includes("objective 2") || !legend.includes("your pin 1") || legend.includes("tracking")) fail(`the live legend reads ${legend}`);
  await shot("live-map");

  const hereBefore = await hereAt();
  live = { ...live, player: { ...player, x: 150, y: 500 } };
  announce();
  await until("the map to follow V", async () => (await shows("71 m")()) && JSON.stringify(await hereAt()) === JSON.stringify(hereBefore));
  await drag(60, 40);
  const panned = await hereAt();
  live = { ...live, player: { ...player, x: 200, y: 550 } };
  announce();
  await until("V moving off where the player panned", async () => (await shows("100 m")()) && JSON.stringify(await hereAt()) !== JSON.stringify(panned));
  await sleep(300);
  if (await centred()) fail("the map followed V after the player panned away");
  await page.click("[data-part=map-tool][data-recentre]");
  await until("recentring on V", centred);
  live = { ...live, player: { ...player, x: 250, y: 600 } };
  announce();
  await until("the map to follow V after recentring", async () => (await shows("158 m")()) && (await centred()));
  await page.click("[data-part=map-tool][aria-label='Zoom out']");
  await sleep(200);
  live = { ...live, player: { ...player, x: 260, y: 610 } };
  announce();
  await until("the map to follow V after the player zoomed out", async () => (await shows("171 m")()) && (await centred()));
  live = { ...live, player: { ...player, x: 250, y: 600 } };
  announce();
  await until("V back where the next checks expect", async () => (await shows("158 m")()) && (await centred()));

  await page.view("quests");
  await until("the tracked objective on every view", shows(quest, "158 m", "Lantern Run"));
  const small = await run("[...document.querySelectorAll('[data-part=summary], [data-part=summary] *')].filter((e) => e.textContent.trim() && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.className || e.tagName)");
  if (small.length) fail(`live text under 16 px: ${small}`);
  await shot("live-journal");
  await page.size(360, 740);
  for (const view of ["quests", "map"]) {
    await page.view(view);
    await sleep(200);
    await until(`the narrow ${view}`, async () => (await page.sideways(), true));
  }
  await page.size(412, 915);
  await page.view("map");

  liveWritten = Date.now() - 8000;
  announce();
  await until("the state written 8 seconds ago", () => shows("updated just now")());
  await until("the live tier to lapse with no new reply", async () => (await shows("Live stopped just now", "Last save", "Saved at Lantern Docks")()) && (await without(quest)), 60);
  await until("the map back on the save", centred);
  if ((await run("document.querySelector('[data-part=map-surface]').getAttribute('aria-label')")).includes("live")) fail("an old live state is still drawn as live");
  if (!(await run("document.querySelector('[data-part=offer]').hidden"))) fail("the adapter is offered to a player who has it, once the game stops");
  await shot("live-stale");

  liveWritten = null;
  liveAge = 1;
  await page.refetch();
  await until("V again once the adapter writes after a silence", async () => (await shows("updated just now", quest)()) && (await run("document.querySelector('[data-part=map-here-entry]')?.textContent")) === "V");

  live = { ...live, player: null };
  announce();
  await until("the game at a menu", shows("At a menu or loading, not in Night City", quest, objective, "the map marks where the last save was made"));
  if (await run("!!document.querySelector('.live-distance')")) fail("a distance shows with no one in the world");
  await until("the map on the save while no one is in the world", async () => (await centred()) && (await shows("Saved at Lantern Docks")()));
  await shot("live-menu");

  liveBroken = true;
  await page.refetch();
  await until("a failing live reply to be a notice that keeps the page", shows("The hub says:", "showing the last result", "At a menu or loading", quest));
  liveBroken = false;
  live = { player: { x: "east", y: null }, tracked: [1, 2], waypoint: 5 };
  await page.refetch();
  await until("a malformed live document to show nothing of it", async () => (await shows("At a menu or loading")()) && (await without(quest, "the hub says")));
  if (await shows("fault in the page")()) fail("a reply made the page fault");

  page.clean();
  console.log("ok: the frame's checks; the tracked quest first and open with its description and kinds; quests open and close, lists filter, the quest beside the list when wide; a refresh keeps what is open and the scroll; another save from the list; a busy hub keeps the page; a vanished save; the map's error and building notices, tiles of the right version, the save's place and tracked quest, the offer of the live tier and the saves tier; drag, recentre, a new map version, a save without a position; the character's headline, attributes, chosen tree, owned and locked perks, perks that open, other trees, no sideways scroll, the perk beside the tree when wide; trees unavailable and an old save's build; the live tier on an announcement that fetches only the live state, with V, heading, target and pin, following V, panning or zooming out to stop and recentring to resume, the tracked objective on every view, live text sizes, no sideways scroll; the live tier lapsing on its own, coming back, the game at a menu, and bad live replies");
} finally {
  stop();
}
