// The demo's built client against a canned hub in a headless browser. Every name here is made up.
import { checkFrame, start, until } from "@gbsp/frame/smoke";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

function png(size, rgb) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(size).fill(rgb).flat())]);
  const pixels = deflateSync(Buffer.concat(Array(size).fill(row)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
}

const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
const save = (folder, name, seconds, level) => ({ folder, name, playthrough: "", time: ago(seconds), level, playSeconds: 0, x: 0, z: 0 });
const playthroughs = {
  playthroughs: [
    { id: "0a0a0a0a", saves: [save("ManualSave-2", "Manual save 2", 4 * 60 + 5, 3), save("AutoSave-1", "Autosave", 2 * 3600, 2)] },
    { id: "0b0b0b0b", saves: [save("OldRun", "Manual save 1", 40 * 86400, 7)] },
  ],
};
const quests = {
  "ManualSave-2": {
    active: [
      { path: "errand", title: "Test errand", type: "side", objectives: [{ text: "Ring the test bell" }] },
      { path: "parcel", title: "Test parcel", type: "main", tracked: true, objectives: [{ text: "Carry it to the test pier", counter: 3, tracked: true }, { text: "Ask for a receipt", optional: true }] },
    ],
    succeeded: [{ path: "first", title: "First test parcel", type: "main" }],
    failed: [{ path: "lost", title: "Lost test parcel", type: "side" }],
  },
  "AutoSave-1": { active: [{ path: "older", title: "An older test errand", type: "side", objectives: [{ text: "Wait at the test gate" }] }], succeeded: [], failed: [] },
};

const nothing = { players: [], vehicles: [], found: 0, rendering: false, map: null };
const places = Array.from({ length: 34 }, (_, i) => ({ id: `place-${i}`, name: `Test place ${i}`, x: 100 + (i % 6) * 150, z: 200 + Math.floor(i / 6) * 120 }));
const hub = { state: nothing, places: [], playthroughs, writtenAt: undefined, savesOnly: false, failPlaces: 0, tiles: 0, newestCut: false, hangState: false };
const tile = png(4, [200, 214, 150]);

const { page, hub: canned, stop } = await start({
  dist: join(import.meta.dirname, "dist"),
  handle: (url) => {
    const tier = hub.savesOnly ? { "GBSP-Tier": "saves" } : {};
    const written = hub.writtenAt === undefined ? {} : { "Last-Modified": new Date(hub.writtenAt ?? Date.now()).toUTCString() };
    switch (url.pathname) {
      case "/state":
        if (hub.hangState) return (hub.hangState = false), new Promise(() => {});
        return { body: hub.state, headers: { ...written, ...tier } };
      case "/places":
        if (hub.failPlaces-- > 0) return { status: 500, body: { error: "made-up failure" } };
        // Written once, when the game started, so the page's age follows the state file alone.
        return { body: hub.places, headers: { ...(hub.writtenAt === undefined ? {} : { "Last-Modified": new Date(Date.now() - 4 * 3600e3).toUTCString() }), ...tier } };
      case "/playthroughs":
        return { body: hub.playthroughs, headers: tier };
      case "/quests": {
        // With no save named, the reader gives the newest it can read.
        const folder = url.searchParams.get("save") ?? (hub.newestCut ? "AutoSave-1" : "ManualSave-2");
        const log = quests[folder];
        if (!log) return { status: 404, body: { error: "no such save" } };
        const saved = playthroughs.playthroughs.flatMap((p) => p.saves).find((s) => s.folder === folder);
        return { body: { save: saved, language: "en-gb", quests: log, ignored: [{ file: "test.mod.json", reason: "made-up reason" }] }, headers: tier };
      }
    }
    if (/^\/tiles\/r7\/\d+\/\d+\/\d+$/.test(url.pathname)) {
      hub.tiles++;
      return { body: tile, headers: { "content-type": "image/png" } };
    }
  },
});

const expect = async (what, check) => {
  if (!(await check())) throw new Error(what);
};
const chips = () => page.run("[...document.querySelectorAll('[data-part=chip]')].map((c) => c.getAttribute('aria-label')).join('|')");
const markers = () => page.run("Number(document.querySelector('[data-part=map-marks]')?.dataset.markers)");
const here = () => page.run("(() => { const r = document.querySelector('[data-part=map-here]')?.getBoundingClientRect(); return r && [Math.round(r.left), Math.round(r.top)].join(','); })()");
const rows = () => page.run("[...document.querySelectorAll('[data-part=quest-row]')].map((r) => r.querySelector('[data-part=quest-name]').textContent).join('|')");

try {
  await page.size(412, 915);
  await page.reload();
  await until("the newest save", page.shows("manual save 2", "saved 4 minutes ago", "last save", "level 3"));
  await until("the map's sentence before the game runs", page.shows("the map shows once the game runs with the adapter"));
  await expect("the adapter is not offered", page.shows("follow the courier live"));
  await page.shot("saves");

  await page.view("quests");
  await until("the tracked quest first", async () => (await rows()) === "Test parcel|Test errand");
  await until("its objectives, open", page.shows("tracking", "carry it to the test pier", "total 3", "ask for a receipt", "optional"));
  await until("where the names come from", page.shows("in British English", "1 mod file was ignored: test.mod.json (made-up reason)"));
  await page.shot("quests");
  await page.click("[data-part=quest-list]:not([aria-pressed=true])");
  await until("the finished quests", async () => (await rows()) === "First test parcel|Lost test parcel");
  await page.click("[data-part=quest-list]:not([aria-pressed=true])");
  await until("the active quests again", async () => (await rows()) === "Test parcel|Test errand");

  await page.click("[data-part=save]");
  await until("the list of saves", () => page.run("!!document.querySelector('[data-part=saves]')?.hasAttribute('data-open')"));
  await expect("the list does not say each save's level and playthrough", page.shows("level 2 · playthrough 0a0a0a0a · 2 hours ago", "level 7 · playthrough 0b0b0b0b"));
  await page.shot("saves-list");
  await page.click('[data-part=save-row][data-save="AutoSave-1"]');
  await until("the chosen save's quests", async () => (await page.shows("saved 2 hours ago", "level 2")()) && (await rows()) === "An older test errand");
  await page.click("[data-part=save]");
  await until("the list of saves again", () => page.run("!!document.querySelector('[data-part=saves]')?.hasAttribute('data-open')"));
  await page.click('[data-part=save-row][data-save="OldRun"]');
  await until("a save the hub does not know", page.shows("no such save."));
  // The game is writing the newest save, so its time moves and the page asks for it again.
  const newest = playthroughs.playthroughs[0].saves[0];
  const savedAt = newest.time;
  [hub.newestCut, newest.time] = [true, ago(4 * 60)];
  await page.refetch();
  await page.click("[data-part=save]");
  await until("the list of saves once more", () => page.run("!!document.querySelector('[data-part=saves]')?.hasAttribute('data-open')"));
  await page.click('[data-part=save-row][data-save="ManualSave-2"]');
  await until("the save before a newest one cut short", async () => (await page.shows("the newest save cannot be read; these are the quests of autosave, saved 2 hours ago.")()) && (await rows()) === "An older test errand");
  [hub.newestCut, newest.time] = [false, savedAt];
  console.log("ok: the newest save with its level, the adapter offered, the tracked quest first with its objectives and tags, the names' language and the ignored mod file, finished quests, the saves listed with level and playthrough, another save's quests, a save the hub does not know, the save before a newest one cut short");

  hub.state = {
    players: [
      { name: "Tester", local: true, x: 400, z: 500, heading: 90 },
      { name: "Visitor", x: 700, z: 450, heading: 0 },
    ],
    vehicles: [{ name: "Test boat", x: 500, z: 100, heading: 270 }],
    // Only place 32: a mask past 32 bits.
    found: 2 ** 32,
    rendering: false,
    map: { version: "r7", minX: 0, minZ: 0, maxX: 1024, maxZ: 1024, maxZoom: 2 },
  };
  hub.places = places;
  hub.writtenAt = null;
  hub.failPlaces = 1;
  await page.run("history.replaceState(null, '', location.pathname); localStorage.clear()");
  await page.reload();
  await until("the notice for the failed fetch", page.shows("the hub says: made-up failure"));
  await until("the events stream after the reload", () => canned.announce("state"));
  await until("the live tier", page.shows("live", "updated just now"));
  await until("the failed places fetched again at the next poll", async () => !(await page.shows("made-up failure")()), 150);
  const stateReplies = () => canned.requests.filter((r) => r === "/state").length;
  const [repliesBefore, hungAt] = [stateReplies(), Date.now()];
  hub.hangState = true;
  canned.announce("state");
  await until("the live tier after a state reply that never came", async () => stateReplies() > repliesBefore && (await page.shows("live", "updated just now")()), 250);
  const recovery = Date.now() - hungAt;
  if (recovery < 8000 || recovery > 20000) throw new Error(`a hung state reply should hold the page up for about the 10 s time limit: ${recovery} ms`);
  await expect("the adapter is offered on the live tier", async () => !(await page.run("document.querySelector('[data-part=offer]').checkVisibility()")));
  await until("only the 33rd place reached", async () => (await chips()) === "Places reached, 1 of 34|Places not reached yet, 33|Other players, 1|Ferry, 1");
  await until("every place and mover drawn", async () => (await markers()) === 36);
  await until("the map's tiles", async () => hub.tiles > 0);
  await page.shot("live");
  // Once no view has a sentence of its own in the notices, which would show them in one view only.
  await checkFrame({ page, hub: canned }, { fill: "map", page: "quests" });
  await page.view("map");

  // A drag stops the map following the courier, so the courier's move shows on the screen.
  const [x, y] = [206, 600];
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 5; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + i * 20, y, button: "left", buttons: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + 100, y, button: "left", buttons: 0, clickCount: 1 });
  await until("the map no longer following", () => page.run("document.querySelector('[data-part=map-tool][data-recentre]')?.getAttribute('aria-pressed') === 'false'"));
  const before = await here();
  hub.state = { ...hub.state, players: [{ ...hub.state.players[0], x: 420, z: 480 }, hub.state.players[1]] };
  canned.announce("state");
  await until("the courier moved east and south on the screen", async () => {
    const [[x0, y0], [x1, y1]] = [before, await here()].map((at) => at.split(",").map(Number));
    return x1 > x0 && y1 > y0;
  });
  await page.shot("moved");

  hub.writtenAt = Date.now() - 3 * 3600e3;
  canned.announce("state");
  await until("the stale courier", page.shows("live stopped 3 hours ago", "last save", "saved "));
  await expect("the adapter is offered to a player who has it, once the game stopped", async () => !(await page.shows("follow the courier live")()));
  await page.shot("stale");

  hub.savesOnly = true;
  hub.state = nothing;
  await page.reload();
  await until("the player's choice of the saves tier", page.shows("kept to your saves: the map comes from the adapter."));
  await expect("the adapter is offered to a player who chose the saves tier", async () => !(await page.run("document.querySelector('[data-part=offer]').checkVisibility()")));
  hub.savesOnly = false;

  hub.playthroughs = { playthroughs: [] };
  await page.reload();
  await until("the tabs after the reload", () => page.view("quests").then(() => true));
  await until("the sentence for no saves", page.shows("there are no saves yet."));
  await page.shot("no-saves");

  page.clean();
  console.log("ok: a failed fetch tried again, the frame's checks, the live tier through events, a place past the 32nd, every marker and the tiles, the courier moving, the stale courier with the save's age, the saves tier the player chose, no saves, no errors and nothing from other origins");
} finally {
  stop();
}
