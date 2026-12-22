// Big Walk's built client against a canned hub in a headless browser. Every name here is made up.
import { checkFrame, start, until } from "@gbsp/frame/smoke";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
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
const firstSave = "<i>Moss</i> & Fern";
const secondSave = "Second walk";
const saveTimes = { [firstSave]: ago(4 * 60 + 5), [secondSave]: ago(2 * 3600 + 60) };
const solvedIn = { [firstSave]: [true, true, false], [secondSave]: [true, false, false] };
// Made-up constants for the game's own coordinates, its axes turned from the world's.
let coordinates = { north: 30, xAt: 100, zAt: 200, separator: " / " };
const savedDoc = (name = firstSave) => ({
  saves: Object.keys(solvedIn).map((n) => ({ name: n, time: saveTimes[n] })),
  save: { name, time: saveTimes[name] },
  puzzles: ["gourdTestAlpha", "gourdTestBeta", "gourdTestGamma"].map((n, i) => ({ name: n, x: i * 40, z: i * 30, variant: i === 2, solved: solvedIn[name][i] })),
  stations: [{ name: "Test Station A", x: 50, z: -20, color: "#336699", unlocked: true }, { name: "Test Station B", x: -60, z: 80, color: "#993366", unlocked: false }],
  map: { version: "0123456789abcdef", minX: -512, minZ: -512, size: 1024, maxZoom: 2 },
  unplaced: 2,
  coordinates,
});

const nothing = { players: [], map: null, rendering: false };
const hub = {
  building: true,
  savedReply: null,
  savesOnly: false,
  state: nothing,
  // When the adapter last wrote its files: never, now (null), or a time.
  writtenAt: undefined,
  puzzles: [],
  stations: [],
  failPuzzles: 0,
  tiles: 0,
  liveTiles: 0,
};
const tile = png(4, [90, 140, 70]);

const { page, hub: canned, stop } = await start({
  dist: join(import.meta.dirname, "dist"),
  handle: (url) => {
    const written = hub.writtenAt === undefined ? {} : { "Last-Modified": new Date(hub.writtenAt ?? Date.now()).toUTCString() };
    const tier = hub.savesOnly ? { "GBSP-Tier": "saves" } : {};
    const stateFile = (body) => ({ body, headers: { ...written, ...tier } });
    switch (url.pathname) {
      case "/state":
        return stateFile(hub.state);
      case "/puzzles":
        if (hub.failPuzzles-- > 0) return { status: 500, body: { error: "made-up failure" } };
        return stateFile(hub.puzzles);
      case "/stations":
        return stateFile(hub.stations);
      case "/saved": {
        if (hub.building) return { status: 202, body: { building: true, progress: 0.4 } };
        if (hub.savedReply) return hub.savedReply;
        const name = url.searchParams.get("save");
        if (name && !solvedIn[name]) return { status: 404, body: { error: "there is no save of that name" } };
        return { body: savedDoc(name ?? firstSave), headers: tier };
      }
      case "/island-tile":
        hub.tiles++;
        return { body: { png: tile.toString("base64") } };
    }
    if (/^\/tiles\/7\/\d+\/\d+\/\d+$/.test(url.pathname)) {
      hub.liveTiles++;
      return { body: tile, headers: { "content-type": "image/png" } };
    }
  },
});

const expect = async (what, check) => {
  if (!(await check())) throw new Error(what);
};
// innerText follows text-transform, so the readout is read without case.
const readout = async () => (await page.run("document.querySelector('[data-part=map-readout]')?.innerText.replace(/\\s+/g, ' ') ?? ''")).toLowerCase();
const chips = () => page.run("[...document.querySelectorAll('[data-part=chip]')].map((c) => c.getAttribute('aria-label')).join('|')");
const markers = () => page.run("Number(document.querySelector('[data-part=map-marks]')?.dataset.markers)");
const popup = () => page.run("!!document.querySelector('[data-part=saves]')?.hasAttribute('data-open')");

try {
  await page.size(412, 915);
  await until("the island's progress while the hub reads it", async () => (await page.shows("the hub is reading big walk's files")()) && (await page.run("document.querySelector('[data-part=progress]')?.value")) === 0.4);
  await page.shot("building");
  hub.building = false;
  await until("the newest save", page.shows(firstSave, "saved 4 minutes ago", "last save", "2 solved puzzles aren't on the game's map"));
  await expect("the save's name was read as HTML", async () => !(await page.run("!!document.querySelector('[data-part=status] i')")));
  await until("the counts in the legend", async () => (await chips()) === "Puzzles left, 1|Puzzles solved, 2 of 3|Stations unlocked, 1 of 2|Stations locked, 1");
  await expect("the adapter is not offered", page.shows("follow along live"));
  await until("the island's tiles", async () => hub.tiles > 0);
  await page.shot("saves");
  await checkFrame({ page, hub: canned }, { page: "map" });

  await until("every puzzle and station drawn", async () => (await markers()) === 5);
  await page.click("[data-part=chip][data-kind=solved]");
  await until("only the puzzles left", async () => (await markers()) === 3 && (await page.run("location.hash")).includes("hide=solved"));
  await page.shot("saves-left");
  await page.click("[data-part=chip][data-kind=left]");
  await until("no puzzles", async () => (await markers()) === 2);
  await page.click("[data-part=chip][data-kind=solved]");
  await page.click("[data-part=chip][data-kind=left]");
  await until("every puzzle again", async () => (await markers()) === 5 && !(await page.run("location.hash")).includes("hide="));

  await page.click("[data-part=save]");
  await until("the list of saves", popup);
  await expect("the list does not give each save's age", page.shows("4 minutes ago", "2 hours ago"));
  await page.shot("saves-list");
  await page.click(`[data-part=save-row][data-save="${secondSave}"]`);
  await until("the chosen save", async () => (await page.shows(secondSave, "saved 2 hours ago")()) && (await chips()).includes("Puzzles solved, 1 of 3"));
  await expect("the chosen save was not asked for", async () => canned.requests.includes(`/saved?save=${encodeURIComponent(secondSave)}`));

  delete solvedIn[secondSave];
  canned.requests.length = 0;
  await page.reload();
  await until("the newest save, once the chosen one is gone", async () => (await page.shows(firstSave, "saved 4 minutes ago")()) && (await chips()).includes("Puzzles solved, 2 of 3"));
  await expect("a save no longer listed was asked for", async () => !canned.requests.some((r) => r.startsWith("/saved?save=")));

  hub.savedReply = { status: 503, body: { error: "Big Walk's game data was not found in its install folder" } };
  await page.refetch();
  await until("the hub's sentence", page.shows("the hub cannot read big walk right now: big walk's game data was not found in its install folder."));
  await page.shot("saves-unavailable");
  hub.savedReply = null;

  hub.savesOnly = true;
  await page.reload();
  await until("the player's choice of the saves tier", page.shows("kept to your saves", firstSave));
  await expect("the adapter is offered to a player who chose the saves tier", async () => !(await page.shows("follow along live")()));
  hub.savesOnly = false;
  console.log("ok: the frame's checks, the island read with its progress, the newest save with its age, counts and unplaced puzzles, an escaped save name, island tiles, the adapter offered, puzzles shown and hidden, choosing a save with each save's age, a chosen save that is gone, the hub's sentence, the saves tier the player chose");

  hub.state = {
    players: [
      { name: "Me", local: true, color: "#f2c84b", x: 100, z: 200, yaw: 0 },
      { name: "Fern", color: "#c03a0e", x: 260, z: 120, yaw: 1 },
    ],
    trains: [{ name: "Train", x: -150, z: -40, yaw: Math.PI / 2 }],
    map: { version: 7, minX: -512, minZ: -512, size: 1024, maxZoom: 2 },
    rendering: false,
    solvedPuzzles: 0,
    unlockedStations: 0,
  };
  hub.writtenAt = null;
  hub.puzzles = [{ name: "gourdTestDelta", x: 60, z: 170 }];
  hub.stations = [{ name: "Test Station C", x: 120, z: 230 }];
  saveTimes[firstSave] = ago(3600);
  solvedIn[secondSave] = [true, false, false];
  hub.failPuzzles = 1;
  canned.requests.length = 0;
  await page.run("history.replaceState(null, '', location.pathname)");
  await page.reload();
  await until("the notice for the failed fetch", page.shows("the hub says: made-up failure"));
  await until("the events stream after the reload", () => canned.announce("state"));
  await until("the live position", async () => (await readout()).includes("you: 76 / 286") && (await page.shows("live", "updated just now")()));
  await until("the failed puzzle fetch tried again at the next poll", async () => canned.requests.filter((r) => r === "/puzzles").length >= 2 && !(await page.shows("made-up failure")()), 150);
  await until("the live puzzle list", async () => (await chips()) === "Puzzles left, 1|Stations locked, 1|Other players, 1|Trains, 1");
  await expect("the legend's icon for other players does not point up with its eyes ahead", () =>
    page.run(`(() => {
      const c = document.querySelector('[data-part=chip][data-kind=player] canvas'), g = c.getContext('2d'), m = c.width / 2, r = c.width * 0.4 / 1.5;
      const at = (x, y) => g.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
      const eye = at(m + 0.4 * r, m - 0.35 * r);
      return at(m, m - 1.2 * r)[3] > 0 && at(m, m + 1.25 * r)[3] === 0 && eye[0] > 200 && eye[1] > 200 && eye[2] > 200;
    })()`),
  );
  await expect("another player is not listed with how far away", async () => (await readout()).includes("fern: 226 / 385 · 179 m"));
  await expect("the save cannot be chosen while the live tier is newer", async () => (await page.run("document.querySelector('[data-part=save]')?.textContent")) === firstSave);
  await until("the live tiles", async () => hub.liveTiles > 0);
  await page.shot("live");
  hub.building = true;
  await page.reload();
  await until("the live map while the saves are first read", async () => (await page.shows("the hub is reading big walk's files", "live")()) && (await page.run("!!document.querySelector('[data-part=map-here]')?.checkVisibility()")));
  hub.building = false;
  await until("the saves once read", async () => (await readout()).includes("you: 76 / 286") && !(await page.shows("reading big walk's files")()));
  await until("the events stream after the reload", () => canned.announce("state"));

  hub.state = { ...hub.state, players: [{ ...hub.state.players[0], x: 220, z: 170 }, hub.state.players[1]] };
  canned.announce("state");
  await until("the move through events", async () => (await readout()).includes("you: 162 / 375"));
  await sleep(2200);
  await expect("the map does not follow the player", () => page.run("(() => { const h = document.querySelector('[data-part=map-here]').getBoundingClientRect(), s = document.querySelector('[data-part=map-surface]').getBoundingClientRect(); return Math.abs(h.left - (s.left + s.width / 2)) < 2; })()"));
  await page.shot("moved");

  await expect("the pin does not ask for the game's own axes in its order", async () => {
    await page.click("[data-tool=pin]");
    await until("the pin's popup", () => page.run("!!document.querySelector('[data-part=map-pin]')?.hasAttribute('data-open')"));
    return (await page.run("[...document.querySelectorAll('[data-part=map-pin-field]')].map((f) => f.innerText.trim()).join('|')")) === "Z|X";
  });
  await page.run("const [z, x] = document.querySelectorAll('[data-part=map-pin] input'); z.value = '226'; x.value = '385'");
  await page.click("[data-part=map-pin-go]");
  await until("the pin at the game's numbers", async () => (await readout()).includes("pin: 226 / 385 ·"));
  await page.click("[data-tool=pin]");
  await until("the pin's popup again", () => page.run("!!document.querySelector('[data-part=map-pin]')?.hasAttribute('data-open')"));
  await page.click("[data-part=map-pin-clear]");
  await until("the pin cleared", async () => !(await readout()).includes("pin:"));

  hub.writtenAt = Date.now() - 3 * 3600e3;
  canned.announce("state");
  await until("the stale position", async () => (await page.shows("live stopped 3 hours ago")()) && (await readout()).includes("was at: 162 / 375"));
  await until("the newer save over the stale live tier", async () => (await page.shows("saved 1 hour ago", "last save")()) && (await chips()).startsWith("Puzzles left, 1|Puzzles solved, 2 of 3"));
  await page.shot("stale");

  coordinates = null;
  await page.refetch();
  await until("no readout or pin when the hub could not read the game's coordinates", async () => !(await page.run("!!document.querySelector('[data-tool=pin]')")) && (await readout()) === "");

  hub.writtenAt = null;
  hub.state = { ...hub.state, players: [], rendering: true };
  canned.announce("state");
  await until("the notices while the adapter draws the map and the player is not in the world", page.shows("drawing the map…", "waiting for you to enter the world…"));
  page.clean();
  console.log("ok: a failed fetch tried again, the live position with others and trains, live over an older save with the save still choosable, a move through events that the map follows, the stale position, a newer save over stale live, the game's own coordinates in the readout and the pin and none when the hub has none, the adapter drawing the map and waiting for the player");
} finally {
  stop();
}
