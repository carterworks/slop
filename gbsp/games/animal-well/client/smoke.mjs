// Check of the built client in a real browser against canned, made-up hub replies: no game, no hub.
import { checkFrame, start, until } from "@gbsp/frame/smoke";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Bits run least significant first within each byte, so a rectangle starting mid-byte catches the wrong order.
function bitmap(width, height, rects) {
  const stride = width / 8;
  const bytes = new Uint8Array(stride * height);
  for (const [x0, y0, x1, y1] of rects) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) bytes[y * stride + (x >> 3)] |= 1 << (x & 7);
  }
  return Buffer.from(bytes).toString("base64");
}
const grid = { width: 200, height: 132, roomWidth: 40, roomHeight: 22 };
const maps = {
  1: {
    slot: 1,
    ...grid,
    revealed: bitmap(200, 132, [[45, 25, 110, 60], [70, 60, 90, 100]]),
    saveRoom: { x: 2, y: 2 },
    pencil: bitmap(200, 132, [[53, 40, 59, 41], [100, 80, 104, 81]]),
    // The stamp at x 150 lies outside what was seen, so the crop must grow by a room to hold it.
    stamps: [{ x: 60, y: 30, kind: 2 }, { x: 80, y: 70, kind: 2 }, { x: 150, y: 70, kind: 0 }, { x: 95, y: 45, kind: 5 }],
  },
  2: { slot: 2, ...grid, revealed: bitmap(200, 132, [[5, 3, 30, 15], [150, 120, 170, 130]]), saveRoom: { x: 0, y: 0 }, pencil: bitmap(200, 132, []), stamps: [] },
};
// Slot 1's map is cropped to the rooms from 40,22.
const CROP = [40, 22];
const FILL = "43,26,96";
const EDGE = "184,160,240";
const BLACK = "0,0,0";
const PENCIL = "253,254,254";
const PENCIL_DIM = "110,106,128";
const KIND = { 0: "255,92,92", 2: "108,240,122", 5: "255,122,217" };

// The game stamps a slot with its local time and no zone; the slot played last was saved when the
// file was written.
const fileDate = new Date(Date.now() - 3 * 3600e3);
const two = (n) => String(n).padStart(2, "0");
const local = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
const lastSaved = local(fileDate);
const lastSavedShown = lastSaved.replaceAll("-", "/").replace("T", " ");

const pattern = (length, every) => Array.from({ length }, (_, i) => i % every === 0);
const slots = [
  { slot: 1, empty: false, savedAt: "2026-05-14T09:02:07", playTime: 4000, totalTime: 4100, steps: 1200, deaths: 7, hits: 31, eggs: pattern(64, 3), flames: [true, false, false, false], tools: 2, items: 1, matches: 0, firecrackers: 5, keys: 1, bunnies: 0 },
  { slot: 2, empty: false, savedAt: lastSaved, playTime: 9045, totalTime: 9500, steps: 31877, deaths: 12, hits: 158, eggs: pattern(64, 5), flames: [true, false, true, false], tools: 3, items: 2, matches: 4, firecrackers: 5, keys: 1, bunnies: 6 },
  { slot: 3, empty: true },
];
const fileTime = fileDate.toISOString();
const busy = { status: 503, body: { error: "the game is writing its save; try again in a moment" } };
let slotsDown = false;
let mapDown = false;

const smoke = await start({
  dist: join(import.meta.dirname, "dist"),
  handle: (url) => {
    if (url.pathname === "/slots") return slotsDown ? busy : { body: { fileTime, lastPlayed: 2, slots } };
    if (url.pathname !== "/map") return;
    if (mapDown) return busy;
    const map = maps[url.searchParams.get("slot")];
    return map ? { body: map } : { status: 404, body: { error: "this slot is empty" } };
  },
});
const { page, hub, stop } = smoke;
const { run, shows, shot } = page;
const requests = hub.requests;

try {
  const fail = (message) => {
    throw new Error(message);
  };
  const pressed = () => run("document.querySelector('[data-part=save]').textContent");
  const listOpen = () => run("!!document.querySelector('[data-part=saves]')?.hasAttribute('data-open')");
  const openList = async () => {
    await page.click("[data-part=save]");
    await until("the list of slots", listOpen);
  };
  const chooseSlot = async (n) => {
    if (!(await listOpen())) await openList();
    await page.click(`[data-part=save-row][data-save="${n}"]`);
    await until("the list to close", async () => !(await listOpen()));
  };
  const picture = "document.querySelector('[data-part=map-picture]')";
  const canvasSize = () => run(`${picture} && [${picture}.width, ${picture}.height].join()`);
  const pixel = (x, y) => run(`[...${picture}.getContext('2d').getImageData(${x}, ${y}, 1, 1).data.slice(0, 3)].join()`);
  // Counts the opaque pixels of a colour on the marks layer within `half` picture pixels of a
  // picture point, and where their middle lies in picture pixels.
  const markAt = (px, py, rgb, half = 6) =>
    run(`(() => {
    const pic = ${picture}, c = document.querySelector('[data-part=map-marks]');
    const p = pic.getBoundingClientRect(), b = c.getBoundingClientRect(), ratio = c.width / b.width, s = (p.width / pic.width) * ratio;
    const r = Math.ceil(${half} * s), x0 = Math.round((p.left - b.left) * ratio + ${px} * s - r), y0 = Math.round((p.top - b.top) * ratio + ${py} * s - r);
    const d = c.getContext('2d').getImageData(x0, y0, 2 * r, 2 * r).data;
    let [n, sx, sy] = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] !== 255 || [d[i], d[i + 1], d[i + 2]].join() !== '${rgb}') continue;
      n++;
      sx += (i / 4) % (2 * r) + 0.5;
      sy += Math.floor(i / 4 / (2 * r)) + 0.5;
    }
    return n && [n, ${px} + (sx / n - r) / s, ${py} + (sy / n - r) / s];
  })()`);
  const stampsDrawn = async (where) => {
    for (const { x, y, kind } of maps[1].stamps) {
      const [px, py] = [x + 4 - CROP[0], y + 4 - CROP[1]];
      const got = await markAt(px, py, KIND[kind]);
      if (!got || Math.abs(got[1] - px) > 1 || Math.abs(got[2] - py) > 1) fail(`${where}, the kind ${kind} stamp at ${x},${y} is not drawn around its middle: ${got}`);
    }
    for (const rgb of Object.values(KIND)) if (await markAt(10, 73, rgb)) fail(`${where}, a mark is drawn where there is no stamp`);
  };
  const chips = () => run("[...document.querySelectorAll('[data-part=chip]')].map((b) => b.getAttribute('aria-label') + (b.getAttribute('aria-pressed') === 'true' ? ' pressed' : '')).join('|')");
  // The map draws the pick on the next frame after it reaches the URL.
  const chip = async (kind) => {
    await page.click(`[data-part=chip][data-kind="${kind}"]`);
    await run("new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))");
  };
  const onlyKind2 = async (where) => {
    if ((await chips()) !== "kind 0, 1|kind 2, 2 pressed|kind 5, 1") fail(`${where}, the chips read ${await chips()}`);
    if ((await run("location.hash")) !== "#save=1&pick=2") fail(`${where}, the chosen kind is not in the URL: ${await run("location.hash")}`);
    if (!(await markAt(44, 52, KIND[2]))) fail(`${where}, the chosen kind is not drawn in full`);
    if (await markAt(114, 52, KIND[0])) fail(`${where}, another kind is not dimmed`);
    if ((await pixel(13, 18)) !== PENCIL_DIM) fail(`${where}, the pencil is not dimmed: ${await pixel(13, 18)}`);
  };
  const quiet = async (what, check) => {
    const before = requests.length;
    await page.refetch();
    await until("a poll", async () => requests.length > before);
    await sleep(400);
    const asked = requests.slice(before);
    if (!check(asked)) fail(`${what}: ${asked.join(" ")}`);
  };
  const noticeShown = () => run("document.querySelector('[data-part=notices]').innerText");

  await page.size(412, 915);
  await until("the status element", shows("animal well", "slot 2", `${lastSavedShown}, saved 3 hours ago`, "last save"));
  await until("the map of the slot played last", async () => requests.includes("/map?slot=2") && (await canvasSize()) === "200,132");
  if ((await page.selected()) !== "map") fail(`the map is not open by default: ${await page.selected()}`);
  await page.sideways();
  if (!(await shows("No stamps or pencil lines yet. Those you put on the game's map show here after you next save at a telephone.")())) fail("a slot with no marks does not say so");
  if ((await run("document.querySelectorAll('[data-part=chip]').length")) !== 0) fail("a slot with no marks shows chips");
  await shot("map-412-slot2");

  await page.view("collections");
  for (const expected of ["13 / 64", "2 / 4", "31,877", "158", "2:30:45", "bunnies", "firecrackers"]) {
    if (!(await shows(expected)())) fail(`collections lack ${expected}:\n${await page.text()}`);
  }
  if ((await run("document.querySelectorAll('[data-part=members], .cell').length")) !== 0) fail("collections show a grid of eggs or flames");
  await page.sideways();
  await shot("collections-412");

  await openList();
  for (const expected of [lastSavedShown, "2026/05/14 09:02:07", "new"]) if (!(await shows(expected)())) fail(`the list of slots lacks ${expected}`);
  if ((await run("document.querySelector('[data-part=save-row][data-save=\"2\"]').getAttribute('aria-label')")) !== `slot 2, ${lastSavedShown}, 13 eggs, 2 flames`) fail("a slot's row is not labelled");
  await shot("slots-412");
  await page.key("Escape");
  await until("the list to close", async () => !(await listOpen()));
  await page.view("map");

  await chooseSlot(1);
  await until("the map of slot 1", async () => requests.includes("/map?slot=1") && (await canvasSize()) === "120,88");
  if ((await run("location.hash")) !== "#save=1") fail(`the choice is not in the URL: ${await run("location.hash")}`);
  for (const [name, [x, y], colour] of [["revealed inside", [20, 18], FILL], ["revealed edge", [5, 8], EDGE], ["unrevealed", [3, 3], BLACK], ["below the second shape", [60, 80], BLACK], ["before the pencil line", [12, 18], FILL], ["pencil starting mid-byte", [13, 18], PENCIL], ["pencil's end", [18, 18], PENCIL], ["after the pencil line", [19, 18], FILL], ["pencil on unseen black", [60, 58], PENCIL]]) {
    const got = await pixel(x, y);
    if (got !== colour) fail(`the ${name} pixel at ${x},${y} is ${got}, not ${colour}`);
  }
  await until("the map drawn", async () => (await run(`${picture}.getBoundingClientRect().width`)) > 0);
  const marker = JSON.parse(await run(`JSON.stringify([${picture}, document.querySelector('[data-part=map-here]')].map((e) => e.getBoundingClientRect()))`));
  const fraction = ([m, r]) => [(r.left - m.left) / m.width, (r.top - m.top) / m.height, r.width / m.width, r.height / m.height].map((v) => v.toFixed(2)).join();
  if (fraction(marker) !== "0.33,0.25,0.33,0.25") fail(`the save room is not outlined in its room: ${fraction(marker)}`);
  if (!(await shows("last saved here", "2026/05/14 09:02:07")())) fail("the map does not say where and when the player last saved");
  if (await shows("saved 3 hours ago")()) fail("the age of the file is given as another slot's");
  await stampsDrawn("at fit");
  if ((await chips()) !== "kind 0, 1|kind 2, 2|kind 5, 1") fail(`the chips read ${await chips()}`);
  if (!(await shows("4 stamps, and pencil lines")())) fail("the legend does not count the marks");
  if (!(await run("document.querySelector('[data-part=map-surface]').getAttribute('aria-label')")).includes("4 stamps")) fail("the map's label lacks its marks");
  await chip(2);
  await onlyKind2("after tapping a chip");
  await shot("map-412-kind2");
  await page.click("[data-part=map-tool]");
  await sleep(200);
  await onlyKind2("zoomed in");
  await shot("map-412-slot1-zoomed");
  await page.view("collections");
  await until("slot 1's counts", shows("22 / 64", "1 / 4", "1:06:40"));
  await page.view("map");

  await quiet("an unchanged slot fetched its map again", (asked) => asked.every((r) => r === "/slots"));
  slots[0].savedAt = "2026-05-14T09:30:00";
  const before = requests.filter((r) => r === "/map?slot=1").length;
  await page.refetch();
  await until("the map again after the slot was saved", async () => requests.filter((r) => r === "/map?slot=1").length > before);
  await until("kind 2 picked out after the slot was saved again", async () => (await onlyKind2("after the slot was saved again"), true));
  await page.reload();
  await until("the remembered slot after a reload", async () => (await pressed()) === "slot 1" && (await canvasSize()) === "120,88");
  await until("kind 2 picked out after a reload", async () => (await onlyKind2("after a reload"), true));
  await chip(2);
  if ((await run("location.hash")) !== "#save=1" || (await chips()).includes("pressed") || (await pixel(13, 18)) !== PENCIL) fail("tapping the chosen chip again does not clear it");
  await page.click("[data-part=map-tool][data-recentre]");
  await sleep(100);
  await openList();
  await run("document.querySelector('[data-part=save-row][data-save=\"2\"]').focus()");
  await page.refetch();
  await sleep(300);
  if ((await run("document.activeElement?.dataset.save ?? ''")) !== "2") fail("a poll took the focus off a slot");

  await chooseSlot(3);
  await page.view("collections");
  await until("the empty slot", async () => (await noticeShown()).includes("This slot is new: nothing has been played in it yet."));
  await page.view("map");
  await until("the empty slot's map", async () => (await noticeShown()).includes("This slot is new: there is no map yet."));
  await quiet("an empty slot asked for a map", (asked) => !asked.some((r) => r.startsWith("/map")));
  if (requests.includes("/map?slot=3")) fail("a map was asked for the empty slot");
  if (await run("!!document.querySelector('[data-part=map]')?.checkVisibility()")) fail("an empty slot still shows a map");
  await shot("map-412-empty");

  await chooseSlot(1);
  await until("slot 1 again", async () => (await canvasSize()) === "120,88" && (await run("!!document.querySelector('[data-part=map]')?.checkVisibility()")));
  slotsDown = true;
  await page.refetch();
  await until("the busy notice", shows("the game is writing its save; try again in a moment", "showing the last result"));
  if ((await pressed()) !== "slot 1" || (await canvasSize()) !== "120,88" || !(await shows("2026/05/14 09:30:00")())) fail("a busy hub replaced what was already shown");
  await shot("unavailable-412");
  slotsDown = false;
  await page.refetch();
  await until("the notice to clear", async () => (await noticeShown()) === "");

  mapDown = true;
  slots[0].savedAt = "2026-05-14T10:00:00";
  await page.refetch();
  await until("the map's busy notice over the map last read", async () => (await shows("the game is writing its save; try again in a moment", "showing the last result")()) && (await run("!!document.querySelector('[data-part=map]')?.checkVisibility()")) && (await canvasSize()) === "120,88");
  mapDown = false;
  await page.refetch();
  await until("the map after the hub recovered", async () => (await run("!!document.querySelector('[data-part=map]')?.checkVisibility()")) && (await canvasSize()) === "120,88");

  await page.size(360, 740);
  await chooseSlot(2);
  await until("the narrow layout", async () => (await canvasSize()) === "200,132");
  await page.sideways();
  await page.click("[data-part=map-tool]");
  await page.sideways();
  await shot("map-360-zoomed");
  await page.view("collections");
  await page.sideways();
  await shot("collections-360");

  await page.size(1280, 800);
  await page.view("map");
  await shot("map-1280");
  await page.view("collections");
  await shot("collections-1280");

  await page.size(412, 915);
  await page.view("links");
  if ((await run("[...document.querySelectorAll('[data-part=tab]')].map((t) => t.textContent).join()")) !== "Map,Collections,Links") fail("the tabs are not map, collections and links");
  if ((await run("[...document.querySelectorAll('[data-part=link]')].every((a) => a.target === '_blank' && a.rel === 'noopener noreferrer' && a.protocol === 'https:')")) !== true) fail("a link does not open in a new tab outside GBSP");
  if (!(await shows("animal well wiki", "its main page gives nothing away")())) fail("the links do not say what kind of page each is");
  await shot("links-412");

  await checkFrame(smoke, { fill: "map", page: "collections" });

  page.clean();
  console.log("ok: the frame's checks, slot played last opens on its map, how fresh it is, slot list dates, counts and labels, no egg or flame grid, map of each slot, bit order and crop to rooms with the stamps in it, pencil and stamps drawn in place, marks counted per kind, one kind picked out and kept in the URL across a save and a reload, a slot with no marks says so, save room outlined, choice kept in the URL and across a reload, focus kept across a poll, map fetched only when a slot is saved, empty slot asks for no map, busy hub keeps what is shown and recovers, busy map recovers, no sideways scroll at 360 with the map zoomed");
} finally {
  stop();
}
