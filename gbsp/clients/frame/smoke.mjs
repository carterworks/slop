// The frame's own check: the specimen, built, against a canned hub, in both of its looks; every Base
// UI piece the package uses, on Preact, which Base UI does not test itself; and the library build.
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { checkLibrary } from "./smoke/library.mjs";
import { checkClient, checkFrame, start, until } from "./smoke/harness.mjs";
import { VIEWS } from "./src/views.ts";

const glossary = readFileSync(join(import.meta.dirname, "../../GLOSSARY.md"), "utf8").split(/^## Views$/m)[1] ?? "";
const words = [...glossary.matchAll(/^\*\*(.+)\*\*:$/gm)].map((m) => m[1]);
if (JSON.stringify(words) !== JSON.stringify(VIEWS)) throw new Error(`src/views.ts does not list the glossary's views in its order: ${VIEWS} against ${words}`);

// Every package in the workspace, found where pnpm finds them.
const root = join(import.meta.dirname, "../..");
const globs = [...readFileSync(join(root, "pnpm-workspace.yaml"), "utf8").matchAll(/^\s+-\s+(\S+)$/gm)].map((m) => `${m[1]}/package.json`);
const packages = globSync(globs, { cwd: root }).map((file) => ({ folder: dirname(file), ...JSON.parse(readFileSync(join(root, file), "utf8")) }));
const silent = packages.filter((p) => !p.scripts?.smoke).map((p) => p.folder);
if (silent.length) throw new Error(`no smoke script in ${silent}, so pnpm -r smoke, as CI runs it, passes over it without a word: every package in the workspace has one, and a client's builds it and runs checkFrame`);
const loose = packages.flatMap((p) => Object.entries({ ...p.dependencies, ...p.devDependencies }).filter(([name, version]) => name.startsWith("@base-ui/") && !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)).map(([name, version]) => `${name} ${version} in ${p.folder}`));
if (loose.length) throw new Error(`${loose}: Base UI is pinned to an exact version, as Base UI does not test on Preact and this smoke test does (ADR 0012); move it by hand, then run every client's smoke`);
const ported = packages.flatMap((p) => globSync(["smoke.mjs", "smoke/**/*.mjs"], { cwd: join(root, p.folder) }).map((file) => join(p.folder, file))).filter((file) => /\.listen\(\s*[1-9]|(?:localhost|127\.0\.0\.1):\d/.test(readFileSync(join(root, file), "utf8")));
if (ported.length) throw new Error(`${ported}: a smoke test never names a port; it listens on port 0, as start does, so that checks in two checkouts at once never meet`);
// A client's own smoke builds it before start checks it, and a build that breaks a rule fails in the
// build's words, not the rule's; pnpm -r smoke runs this one first, as every client depends on the frame.
for (const p of packages.filter((p) => p.dependencies?.["@gbsp/frame"] || p.devDependencies?.["@gbsp/frame"])) checkClient(join(root, p.folder));

checkLibrary(join(import.meta.dirname));

const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const state = {
  last: "b",
  saves: [
    { id: "a", name: "Morning walk", savedAt: hoursAgo(26), ground: "picture", seen: 3 },
    { id: "b", name: "Long way round", savedAt: hoursAgo(1), ground: "tiles", seen: 5 },
    { id: "c", name: "New save", savedAt: hoursAgo(0.5), ground: "picture", seen: 0 },
  ],
};
const hub = { reply: null, savesOnly: false, noteDown: false, hang: false };
// The live tier's state file, written just now on each request unless writtenAt says otherwise.
const live = { here: { x: 500, y: 500, heading: 30 }, walkers: [{ name: "Wren", x: 540, y: 470, heading: 90, colour: "#ff7a9c" }], lanterns: [{ x: 480, y: 520 }, { x: 560, y: 560 }] };
let writtenAt = null;

const { page, hub: canned, stop, origin } = await start({
  dist: join(import.meta.dirname, "specimen-dist"),
  handle: (url) => {
    if (url.pathname === "/live") return { body: live, headers: { "Last-Modified": new Date(writtenAt ?? Date.now()).toUTCString() } };
    if (url.pathname === "/note") return hub.noteDown ? { status: 503, body: { error: "the save is being written" } } : { body: { text: `A made-up note for save ${url.searchParams.get("save")}.` } };
    if (url.pathname !== "/state") return;
    if (hub.hang) return (hub.hang = false), new Promise(() => {});
    return hub.reply ?? { body: state, headers: hub.savesOnly ? { "GBSP-Tier": "saves" } : {} };
  },
});

const expect = async (what, check) => {
  if (!(await check())) throw new Error(what);
};
const focused = (attribute) => page.run(`document.activeElement?.getAttribute(${JSON.stringify(attribute)}) ?? null`);
const popup = () => page.run("!!document.querySelector('[data-part=saves]')?.checkVisibility()");
// Base UI on Preact ignores an Escape pressed straight after a popup opens, before it has settled;
// a person never presses that fast, so a check waits until the popup is open, done with its
// opening transition and holding the focus, rather than retrying.
const settled = (part) => page.run(`(() => { const p = document.querySelector('[data-part=${part}]'); return !!p?.checkVisibility() && p.hasAttribute('data-open') && !p.hasAttribute('data-starting-style') && !p.hasAttribute('data-ending-style') && p.contains(document.activeElement); })()`);
const openSaves = async (how) => {
  await how();
  await until("the list of saves to open", () => settled("saves"));
};

try {
  // A second check beside this one, as from another checkout: each listens where the system put it.
  (await start({ dist: join(import.meta.dirname, "specimen-dist") })).stop();
  await page.size(412, 915);
  await until("the status element", page.shows("Specimen", "Long way round", "saved 1 hour ago", "Last save", "the lighthouse", "120 m north", "follow along live"));
  await checkFrame({ page, hub: canned }, { fill: "map", page: "collections", unlisted: ["notes"] });

  const tabs = await page.run("[...document.querySelectorAll('[data-part=tab]')].map((t) => t.textContent).join()");
  if (tabs !== "Map,Quests,Character,Inventory,Collections,Notes,Links") throw new Error(`the tabs are not in the glossary's order with a game's own before Links: ${tabs}`);
  await page.view("links");
  await expect("the links do not open outside GBSP in a new tab", async () => (await page.run("[...document.querySelectorAll('[data-part=link]')].map((a) => [a.target, a.rel, a.href].join(' ')).join('|')")) === "_blank noopener noreferrer https://wiki.example.org/specimen|_blank noopener noreferrer https://tools.example.org/lanterns");
  await expect("the links view does not say the pages are other people's", page.shows("other people's pages", "opens in a new browser tab", "a made-up tool that lists lanterns"));
  await page.shot("specimen-links-412");

  await page.view("map");
  for (const look of ["pixel", "clean"]) {
    if (look === "clean") {
      await page.send("Page.navigate", { url: `${origin}/?look=clean#save=a` });
      await until("the clean look", async () => (await page.run("document.documentElement.dataset.look")) === "clean" && (await page.shows("morning walk")()));
    }
    for (const [w, h] of [[412, 915], [1280, 800]]) {
      await page.size(w, h);
      for (const view of ["map", "inventory", "collections"]) {
        await page.view(view);
        await page.shot(`specimen-${look}-${view}-${w}`);
      }
    }
  }
  await page.size(412, 915);

  await page.send("Page.navigate", { url: `${origin}/` });
  await until("the page again", page.shows("long way round"));
  await page.view("map");
  await until("the legend", async () => (await page.run("document.querySelectorAll('[data-part=chip]').length")) === 3);
  await expect("a map with tiles is not drawn", () => page.run("document.querySelector('[data-part=map-tiles]').checkVisibility()"));

  await page.click("[data-part=chip][data-kind=lantern]");
  await until("a picked kind pressed and kept in the URL", async () => (await page.run("document.querySelector('[data-part=chip][data-kind=lantern]').getAttribute('aria-pressed')")) === "true" && (await page.run("location.hash")).includes("pick=lantern"));
  await expect("the map's label does not say what is picked out", async () => (await page.run("document.querySelector('[data-part=map-surface]').getAttribute('aria-label')")).includes("Lanterns picked out"));
  await page.run("document.querySelector('[data-part=chip][data-kind=lantern]').focus()");
  await page.key("ArrowRight");
  await expect("the right arrow does not move along the legend", async () => (await focused("data-kind")) === "shell");
  await page.key(" ");
  await until("Space to press the focused kind", async () => (await page.run("location.hash")).includes("pick=shell"));
  await page.key(" ");
  await until("Space again to let it go", async () => !(await page.run("location.hash")).includes("pick="));
  await page.click("[data-part=chip][data-kind=lantern]");
  await page.run("document.querySelector('[data-part=chip][data-kind=lantern]').focus()");
  state.saves[1].savedAt = hoursAgo(0.9);
  await page.refetch();
  await sleep(300);
  await expect("a refresh took the focus off a legend entry", async () => (await focused("data-kind")) === "lantern");
  await expect("a refresh let go of the picked kind", async () => (await page.run("location.hash")).includes("pick=lantern"));

  await openSaves(() => page.click("[data-part=save]"));
  await expect("the save button does not open the list", async () => (await page.run("document.querySelector('[data-part=save]').getAttribute('aria-expanded')")) === "true" && (await page.run("document.querySelectorAll('[data-part=save-row]').length")) === 3);
  await until("the chosen save marked", async () => (await page.run("document.querySelector('[data-part=save-row][data-highlighted]')?.dataset.save")) === "b" && (await page.run("document.querySelector('[data-part=saves]').contains(document.activeElement)")));
  await page.key("Escape");
  await until("Escape to close the list and return the focus", async () => !(await popup()) && (await focused("data-part")) === "save");
  await openSaves(() => page.key("ArrowDown"));
  await until("the chosen save to take the focus", async () => (await focused("aria-selected")) === "true" && (await focused("data-save")) === "b");
  await page.key("ArrowDown");
  await expect("the down arrow does not move along the list", async () => (await focused("data-save")) === "c");
  await page.key("Escape");
  await until("the list closed", async () => !(await popup()));
  await openSaves(() => page.click("[data-part=save]"));
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 300, y: 880, button: "left", buttons: 1, clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 300, y: 880, button: "left", clickCount: 1 });
  await until("a tap outside to close the list", async () => !(await popup()));
  await expect("a tap outside chose a save", async () => (await page.run("location.hash")).includes("pick=lantern"));
  await openSaves(() => page.click("[data-part=save]"));
  await page.click("[data-part=save-row][data-save=a]");
  await until("the other save", page.shows("morning walk", "saved yesterday"));
  await expect("the save is not in the URL, or the pick was kept for another save", async () => (await page.run("location.hash")) === "#save=a");
  await until("a picture ground", () => page.run("document.querySelector('[data-part=map-picture]')?.isConnected"));
  const transform = () => page.run("document.querySelector('[data-part=map-picture]').style.transform");
  const fitted = await transform();
  await page.click("[data-part=map-tool]");
  await until("the map zoomed in", async () => (await transform()) !== fitted);
  await page.click("[data-part=map-tool][data-recentre]");
  await until("the map centred on where the player saved", async () => {
    const [here, surface] = await page.run("['[data-part=map-here]', '[data-part=map-surface]'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.left + r.width / 2; })");
    return Math.abs(here - surface) < 2;
  });
  await openSaves(async () => {
    await page.run("document.querySelector('[data-part=save]').focus()");
    await page.key("Enter");
  });
  await page.key("ArrowDown");
  await page.key("ArrowDown");
  await page.key("Enter");
  await until("Enter to choose a save", async () => (await page.run("location.hash")) === "#save=c");

  await until("the empty save's notice", page.shows("nothing of the map has been seen in this save yet"));
  await expect("an empty view still shows its map", async () => (await page.run("!!document.querySelector('[data-part=map]')?.checkVisibility()")) === false);
  await page.shot("specimen-empty");

  const offerOpen = () => page.run("[document.querySelector('[data-part=offer-trigger]').getAttribute('aria-expanded'), !!document.querySelector('[data-part=offer-panel]')?.checkVisibility()].join()");
  await page.click("[data-part=offer-trigger]");
  await until("the offer to open", async () => (await offerOpen()) === "true,true" && (await page.shows("install the made-up adapter")()));
  await page.key("Enter");
  await until("Enter on the offer to close it", async () => (await offerOpen()) === "false,false");

  await page.view("collections");
  await page.run("[...document.querySelectorAll('button[data-part=item-head]')].find((b) => b.textContent.includes('Shells')).click()");
  await until("a collection's members, the unfound unnamed", page.shows("spiral shell", "unknown"));
  state.saves[2].savedAt = hoursAgo(0.4);
  await page.refetch();
  await sleep(300);
  await expect("a refresh closed an opened collection", page.shows("spiral shell"));

  const detail = () => page.run("!!document.querySelector('[data-part=detail]')?.checkVisibility() && document.querySelector('[data-part=detail]').hasAttribute('data-open')");
  const openDetail = async (selector, name) => {
    await page.click(selector);
    await until(`the detail of ${name}`, async () => (await settled("detail")) && (await page.run("document.querySelector('[data-part=detail-name]').textContent")) === name);
  };
  await until("the stones open from the start, an unfound one an empty slot", async () => (await page.run("[...document.querySelectorAll('[data-part=item]')].find((i) => i.textContent.includes('Stones')).querySelectorAll('[data-part=slot]').length")) === 5 && (await page.run("document.querySelectorAll('[data-part=member] button[data-part=slot]').length")) === 2);
  await expect("the notes of a collection and of the whole are not shown", page.shows("1 more found that the list does not hold", "last found 3 hours ago"));
  await openDetail("[data-part=member] button[aria-label='Red stone']", "Red stone");
  await expect("the detail lacks its text or facts", page.shows("warm to the touch", "weight"));
  await page.key("Escape");
  await until("Escape to close the detail and give the focus back", async () => !(await detail()) && (await focused("aria-label")) === "Red stone");
  await openDetail("[data-part=member] button[aria-label='Red stone']", "Red stone");
  await openDetail("[data-part=member] button[aria-label='Blue stone']", "Blue stone");
  await page.key("Escape");
  await until("the focus back on the second of two details opened in turn", async () => !(await detail()) && (await focused("aria-label")) === "Blue stone");
  await openDetail("[data-part=member] button[aria-label='Blue stone']", "Blue stone");
  await page.click("[data-part=detail-close]");
  await until("Close to close the detail", async () => !(await detail()));

  await page.run("[...document.querySelectorAll('button[data-part=item-head]')].filter((b) => /Letters|From the north/.test(b.textContent)).forEach((b) => b.getAttribute('aria-expanded') === 'false' && b.click())");
  await until("the letters open", page.shows("first letter"));
  await expect("a missing name is in the page while hidden", async () => !(await page.run("document.documentElement.outerHTML.includes('lost letter')")));
  await expect("the switch is not labelled", page.shows("show names of what's missing", "may spoil the made-up story"));
  await page.click("[data-part=switch]");
  await until("the missing name shown", page.shows("lost letter"));
  await page.reload();
  await until("the switch remembered on", async () => (await page.run("document.querySelector('[data-part=switch]')?.getAttribute('aria-checked')")) === "true");
  await page.run("document.querySelector('[data-part=switch]').focus()");
  await page.key(" ");
  await until("Space to hide the names again", async () => (await page.run("document.querySelector('[data-part=switch]').getAttribute('aria-checked')")) === "false" && !(await page.run("document.documentElement.outerHTML.includes('lost letter')")));

  await page.view("inventory");
  await until("the inventory", page.shows("coins", "321", "oak staff", "80 / 120", "always casts", "1,640", "60%", "half full.", "2 more the list does not hold."));
  await expect("the staff in hand is not marked", async () => (await page.run("[...document.querySelectorAll('[data-part=thing][data-held]')].map((t) => t.querySelector('[data-part=thing-name]').textContent).join()")) === "Oak staff (held)");
  await expect("an icon beside its name, with nothing to open, is read out as well as the name", async () => (await page.run("(() => { const slot = [...document.querySelectorAll('[data-part=thing]')].find((t) => t.textContent.includes('Ore')).querySelector('[data-part=slot]'); return slot.getAttribute('aria-hidden') === 'true' && !slot.hasAttribute('aria-label') && !slot.hasAttribute('role'); })()")) === true);
  await expect("what is out of reach is not dimmed", async () => (await page.run("[...document.querySelectorAll('[data-part=thing][data-dim]')].map((t) => t.querySelector('[data-part=thing-count]').textContent).join()")) === "$ 9999");
  await expect("a staff's slots are not in order with the empty ones", async () => (await page.run("[...document.querySelectorAll('[data-part=thing]')].find((t) => t.textContent.includes('Oak staff')).querySelectorAll('[data-part=slots]')[1].innerHTML.match(/data-part=\"slot\"[^>]*/g).map((s) => s.includes('aria-label') ? (s.includes('data-thing') ? 'button' : 'named') : 'empty').join()")) === "button,empty,named");
  await openDetail("[data-part=slots] button[aria-label=Dart]", "Dart");
  await expect("the dart's detail lacks its facts", page.shows("a made-up dart.", "uses left"));
  state.saves[2].savedAt = hoursAgo(0.3);
  await page.refetch();
  await sleep(300);
  await expect("a refresh closed the detail", detail);
  await page.key("Escape");
  await until("the detail closed", async () => !(await detail()));
  await page.shot("specimen-inventory");
  const row = (name) => `[...document.querySelectorAll('[data-part=quest-row]')].find((r) => r.textContent.includes(${JSON.stringify(name)}))`;
  const expanded = (name) => page.run(`${row(name)}?.getAttribute('aria-expanded')`);
  await page.size(412, 915);
  await page.view("quests");
  await until("the tracked quest open under its row", async () => (await page.shows("the lamp has been dark", "total 40", "7 / 12")()) && (await page.run("!!document.querySelector('[data-part=quest] [data-part=quest-detail]')")));
  await page.shot("specimen-quests-412");
  await page.run(`${row("Mend the nets")}.click()`);
  await until("another quest opened in its place", async () => (await expanded("Mend the nets")) === "true" && (await expanded("Light the lighthouse")) === "false");
  await page.run(`${row("Mend the nets")}.click()`);
  await until("the quest closed", async () => (await expanded("Mend the nets")) === "false" && !(await page.run("!!document.querySelector('[data-part=quest-detail]')")));
  await expect("a quest with nothing to open is a button", async () => (await page.run(`${row("Find twelve shells")}.tagName`)) === "DIV");
  await page.click("[data-part=quest-list]:last-child");
  await until("the finished quests", async () => (await page.shows("bail out the boat", "completed", "failed")()) && !(await page.shows("mend the nets")()));
  await page.run("document.querySelector('[data-part=quest-list][aria-pressed=true]').focus()");
  await page.key("ArrowLeft");
  await page.key(" ");
  await until("the arrow keys and Space to choose a list", async () => (await page.shows("mend the nets")()) && (await focused("data-part")) === "quest-list");
  await page.run(`${row("Light the lighthouse")}.click()`);
  await page.size(1280, 800);
  await until("the quest in the pane beside the list", async () => {
    const [list, pane] = await page.run("['[data-part=quest-group]', '[data-part=pane] [data-part=quest-detail]'].map((s) => document.querySelector(s)?.getBoundingClientRect().toJSON())");
    return pane && pane.left >= list.right && pane.top < list.bottom;
  });
  await page.shot("specimen-quests-1280");
  state.saves[1].savedAt = hoursAgo(0.8);
  await page.refetch();
  await sleep(300);
  await expect("a refresh closed the open quest", async () => (await expanded("Light the lighthouse")) === "true");

  const perk = (name) => `[...document.querySelectorAll('[data-part=perk]')].find((p) => p.textContent.includes(${JSON.stringify(name)}))`;
  await page.size(412, 915);
  await page.view("character");
  await until("the chosen trait's tree", page.shows("tide tables", "joins tide tables and fog sense", "needs wits 6", "points to spend", "knots", "2 promotions", "300 / 1,000 xp"));
  await expect("a list's row lacks its icon, or a list or trait its name for a look", async () => (await page.run("!!document.querySelector('[data-part=listing][data-section=skills] [data-part=listing-row] [data-part=listing-icon][aria-hidden=true] svg') && !!document.querySelector('[data-part=trait][data-id=wits]')")) && (await page.run("[...document.querySelectorAll('[data-part=listing-row]')].map((r) => r.textContent).join('|')")) === "6Knots120 XP|2Rowing15 XP");
  await expect("the chosen trait is not pressed", async () => (await page.run("document.querySelector('[data-part=trait][aria-pressed=true]')?.textContent")) === "Wits3/10 of 10");
  await expect("a trait with no tree can be pressed", async () => (await page.run("[...document.querySelectorAll('[data-part=trait]')].at(-1).tagName")) === "DIV");
  await expect("a screen reader does not hear what a trait's value is", async () => (await page.run("[...document.querySelectorAll('[data-part=trait]')].find((t) => t.textContent.startsWith('Keeper')).textContent")).startsWith("Keeper, level 4"));
  await expect("a trait whose bar is not full is done, or one whose bar is full is not", async () => (await page.run("[...document.querySelectorAll('[data-part=trait][data-done]')].map((t) => t.querySelector('[data-part=trait-name]').textContent).join()")) === "Mender");
  await expect("a locked step or an owned perk does not say so", async () => (await page.run(`${perk("Tide tables")}.textContent`)).includes("owned, rank 1 of 2") && (await page.shows("locked:")()));
  await page.run(`${perk("Tide tables")}.click()`);
  await until("the perk's levels under it", async () => (await page.shows("know the next two")()) && (await page.run(`${perk("Tide tables")}.getAttribute('aria-expanded')`)) === "true");
  await page.shot("specimen-character-412");
  await page.run(`${perk("Moon phases")}.click()`);
  await until("a perk under another opened across its row", async () => (await page.shows("see the moon's phase")()) && !(await page.shows("know the next two")()) && (await page.run("!!document.querySelector('[data-part=twigs] > [data-part=perk-detail]')")));
  await page.size(1280, 800);
  await until("the perk in the pane beside the tree", async () => {
    const [tree, pane] = await page.run("['[data-part=tree]', '[data-part=pane] [data-part=perk-detail]'].map((s) => document.querySelector(s)?.getBoundingClientRect().toJSON())");
    return pane && pane.left >= tree.right;
  });
  await page.shot("specimen-character-1280");
  await page.size(412, 915);
  await page.run("document.querySelector('[data-part=trait][aria-pressed=true]').focus()");
  await page.key("ArrowLeft");
  await page.key(" ");
  await until("the arrow keys and Space to choose another trait", async () => (await page.shows("strong rope")()) && !(await page.shows("tide tables")()));
  await expect("choosing another trait kept a perk open", async () => !(await page.run("!!document.querySelector('[data-part=perk-detail]')")));

  await page.run("location.hash = 'save=b'");
  await page.view("notes");
  await until("the view's own document", page.shows("a made-up note for save b."));
  hub.noteDown = true;
  state.saves[1].savedAt = hoursAgo(0.7);
  await page.refetch();
  await until("the last note kept under the notice", page.shows("the hub cannot read specimen right now: the save is being written. showing the last result", "a made-up note for save b."));
  await page.run("location.hash = 'save=a'");
  await until("no note for a save never fetched, and a notice that says so", async () => (await page.shows("the save is being written. checking again")()) && !(await page.shows("a made-up note")()));
  hub.noteDown = false;
  await page.click("[data-part=check]");
  await until("the other save's note once it can be read", async () => (await page.shows("a made-up note for save a.")()) && !(await page.shows("the save is being written")()));

  state.fault = true;
  await page.refetch();
  await until("a fault in the game's code outside a view to be a notice", async () => (await page.shows("which is a fault in the page, not the game")()) && (await page.run("document.querySelector('[data-part=name]')?.textContent")) === "Specimen");
  delete state.fault;
  await page.refetch();
  await until("the status element back after the fault", async () => (await page.shows("the lighthouse")()) && !(await page.shows("fault in the page")()));
  const made = page.faults.filter((f) => f.includes("a made-up fault"));
  if (!made.length) throw new Error("the page did not log the fault in the game's code");
  page.faults.splice(0, Infinity, ...page.faults.filter((f) => !made.includes(f)));

  // canned.requests counts replies sent, so the one that never came is not among them.
  const asked = () => canned.requests.filter((r) => r === "/state").length;
  const before = asked();
  hub.hang = true;
  await page.refetch();
  await until("the page asking again after a reply that never came", async () => asked() > before && !(await page.shows("cannot reach the hub")()), 200);

  hub.reply = { status: 503, body: { error: "the game's profile folder was not found" } };
  await page.refetch();
  await until("the unavailable notice", page.shows("the hub cannot read specimen right now: the game's profile folder was not found.", "showing the last result"));
  hub.reply = { status: 202, body: { building: true, progress: 0.4 } };
  await page.refetch();
  await until("the building notice", async () => (await page.shows("the hub is reading specimen's files, just this once")()) && (await page.run("document.querySelector('[data-part=progress]')?.checkVisibility() && document.querySelector('[data-part=progress]').value")) === 0.4);
  await page.shot("specimen-building");
  hub.reply = null;
  hub.savesOnly = true;
  await page.refetch();
  await until("the offer hidden when the player chose the saves tier", async () => !(await page.shows("follow along live")()) && !(await page.shows("reading specimen's files")()));

  hub.savesOnly = false;
  await page.send("Page.navigate", { url: `${origin}/?live` });
  const readout = () => page.run("document.querySelector('[data-part=map-readout]')?.innerText.replace(/\\s+/g, ' ') ?? ''");
  await until("the live tier from two documents fetched together", async () => (await page.shows("live", "updated just now")()) && (await readout()).includes("You: -500 / 500"));
  await expect("the readout does not list a place with how far it is", async () => (await readout()).includes("Wren: -470 / 540 · 100 paces"));
  await checkFrame({ page, hub: canned }, { page: "map" });
  await page.shot("specimen-live");

  hub.reply = { status: 202, body: { building: true, progress: 0.4 } };
  await page.reload();
  await until("the live map while the other document is being built", async () => (await readout()).includes("You: -500 / 500") && (await page.shows("the hub is reading specimen's files, just this once")()) && (await page.run("document.querySelector('[data-part=progress]')?.value")) === 0.4);
  hub.reply = { status: 503, body: { error: "the game's profile folder was not found" } };
  await until("the building document polled and then unreadable, the live map kept", async () => (await page.shows("the hub cannot read specimen right now: the game's profile folder was not found. checking again")()) && (await readout()).includes("You: -500 / 500"));
  hub.reply = null;
  await page.refetch();
  await until("both documents read", async () => (await page.shows("long way round")()) && !(await page.shows("cannot read specimen")()));

  await until("the events stream", () => canned.announce("live"));
  const streams = canned.opened;
  canned.silence();
  await until("the quiet stream opened again", () => canned.opened > streams, 200);
  await until("an announcement heard on the stream opened again", () => canned.announce("live") === 1);

  for (let n = 1; n <= 7; n++) {
    await page.send("Page.navigate", { url: `${origin}/?live&n=${n}` });
    await until(`the live page loaded again, ${n} of 7`, async () => (await readout()).includes("You:"));
  }
  await until("one stream open after seven pages", () => canned.announce("live") === 1);

  const offCentre = () => page.run("(() => { const h = document.querySelector('[data-part=map-here]').getBoundingClientRect(), s = document.querySelector('[data-part=map-surface]').getBoundingClientRect(); return Math.abs(h.left - (s.left + s.width / 2)); })()");
  const pressed = (tool) => page.run(`document.querySelector('[data-tool=${tool}]')?.getAttribute('aria-pressed') ?? null`);
  const hereX = () => page.run("document.querySelector('[data-part=map-here]').getBoundingClientRect().left");
  const moveTo = async (x) => {
    live.here = { ...live.here, x };
    canned.announce("live");
    await until(`the move to ${x} announced on events`, async () => (await readout()).includes(`You: -500 / ${x}`));
  };
  await until("the map following here", async () => (await pressed("recentre")) === "true" && (await offCentre()) < 2);
  await moveTo(505);
  await sleep(300);
  await expect("the map stopped following a move", async () => (await offCentre()) < 2);

  await page.click("[data-tool=rotate]");
  const turn = () => page.run("document.querySelector('[data-part=map]').style.getPropertyValue('--frame-map-turn')");
  const heading = () => page.run("parseFloat(document.querySelector('[data-part=map-here]').style.getPropertyValue('--frame-map-heading'))");
  await until("the map turned so the heading is up", async () => (await pressed("rotate")) === "true" && (await turn()) === "-30deg" && Math.abs(await heading()) < 0.01);
  await page.click("[data-tool=rotate]");
  await until("the map back with north up", async () => (await pressed("rotate")) === "false" && (await turn()) === "0deg" && Math.abs((await heading()) - 30) < 0.01);

  const drag = async (dx, dy) => {
    const [x, y] = [206, 480];
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 5; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + (dx * i) / 5, y: y + (dy * i) / 5, button: "left", buttons: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y: y + dy, button: "left", clickCount: 1 });
  };
  await drag(-80, 0);
  await until("a drag to stop following and show the view's middle", async () => (await pressed("recentre")) === "false" && (await readout()).includes("View:") && (await offCentre()) > 40);
  // The next update comes over 2 s after the last, so its glide lasts 2 s.
  await sleep(2100);
  const from = await hereX();
  await moveTo(515);
  await sleep(300);
  const mid = await hereX();
  await sleep(2200);
  const to = await hereX();
  if (!(to > from + 20 && mid > from + 1 && mid < to - 1)) throw new Error(`here did not glide to its new place: ${from}, ${mid}, ${to}`);
  await moveTo(700);
  const jumped = await hereX();
  await sleep(400);
  if (Math.abs((await hereX()) - jumped) > 1) throw new Error("a teleport glided");
  await page.click("[data-tool=recentre]");
  await until("recentring to follow again", async () => (await pressed("recentre")) === "true" && (await offCentre()) < 2 && !(await readout()).includes("View:"));

  const touch = async (type, points) => page.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const labelled = () => page.run("Number(document.querySelector('[data-part=map-marks]').dataset.labels)");
  const pinch = async (from, to) => {
    await touch("touchStart", [[205 - from / 2, 480], [205 + from / 2, 480]]);
    for (let i = 1; i <= 5; i++) {
      const d = from + ((to - from) * i) / 5;
      await touch("touchMove", [[205 - d / 2, 480], [205 + d / 2, 480]]);
    }
    await touch("touchEnd", []);
  };
  const farLabels = await labelled();
  await pinch(50, 170);
  await until("the pinch zoomed in to where the lanterns are labelled", async () => (await labelled()) > farLabels);
  await expect("a pinch stopped following", async () => (await pressed("recentre")) === "true" && (await offCentre()) < 2);
  await pinch(170, 50);
  await until("the pinch back out", async () => (await labelled()) === farLabels);
  await touch("touchStart", [[200, 500]]);
  await touch("touchMove", [[204, 503]]);
  await touch("touchEnd", []);
  await sleep(200);
  await expect("a slip of a few pixels stopped following", async () => (await pressed("recentre")) === "true" && (await offCentre()) < 2);

  const pinOpen = () => page.run("!!document.querySelector('[data-part=map-pin]')?.hasAttribute('data-open')");
  const openPin = async () => {
    await page.click("[data-tool=pin]");
    await until("the pin's popup", () => settled("map-pin"));
  };
  await openPin();
  await page.run("document.querySelector('[data-part=map-pin] input').value = 'north'");
  await page.click("[data-part=map-pin-go]");
  await until("a sentence for a coordinate that is not one", async () => (await page.shows("give a number for each")()) && (await pinOpen()));
  await page.run("const [n, e] = document.querySelectorAll('[data-part=map-pin] input'); n.value = '-460'; e.value = '730'; n.focus()");
  await page.key("Enter");
  await until("Enter to drop the pin and go there", async () => !(await pinOpen()) && (await readout()).includes("Pin: -460 / 730 · 100 paces") && (await readout()).includes("View: -460 / 730") && (await pressed("recentre")) === "false");
  await page.reload();
  await until("the pin kept on the device", async () => (await readout()).includes("Pin: -460 / 730"));
  await openPin();
  await expect("the popup does not start from the pin", async () => (await page.run("[...document.querySelectorAll('[data-part=map-pin] input')].map((i) => i.value).join()")) === "-460,730");
  await page.key("Escape");
  await until("Escape to close the popup and return the focus", async () => !(await pinOpen()) && (await page.run("document.activeElement?.dataset.tool")) === "pin");
  await openPin();
  await page.click("[data-part=map-pin-clear]");
  await until("the pin cleared", async () => !(await pinOpen()) && !(await readout()).includes("Pin:"));

  const drawn = () => page.run("(({ markers, labels }) => `${markers} ${labels}`)(document.querySelector('[data-part=map-marks]').dataset)");
  await until("every marker drawn, the lanterns' labels only from close up", async () => (await drawn()) === "3 1");
  await expect("the chips do not start pressed with their counts", async () => (await page.run("[...document.querySelectorAll('[data-part=chip]')].map((c) => c.getAttribute('aria-label') + ' ' + c.getAttribute('aria-pressed')).join('|')")) === "Lanterns, lit true|Walkers, 1 true");
  await page.click("[data-part=chip][data-kind=lantern]");
  await until("a kind hidden and kept in the URL", async () => (await page.run("location.hash")).includes("hide=lantern") && (await drawn()) === "1 1");
  await page.run("document.querySelector('[data-part=chip][data-kind=lantern]').focus()");
  await page.key(" ");
  await until("Space to show it again", async () => !(await page.run("location.hash")).includes("hide=") && (await drawn()) === "3 1");
  await page.click("[data-tool=zoom-in]");
  await until("the lanterns' labels close up", async () => (await drawn()) === "3 3");
  await until("tiles that carry their picture drawn", () => page.run("(() => { const c = document.querySelector('[data-part=map-tiles]'); return c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data[3] === 255; })()"));

  live.beacons = [{ x: 1000, y: 0 }];
  canned.announce("live");
  const edges = () => page.run("document.querySelector('[data-part=map-marks]').dataset.edges ?? ''");
  await until("an off-screen beacon drawn at the edge, toward it", async () => {
    const [here, surface] = [await page.run("(() => { const r = document.querySelector('[data-part=map-here]').getBoundingClientRect(); return [r.left, r.top]; })()"), await page.run("document.querySelector('[data-part=map-surface]').getBoundingClientRect().toJSON()")];
    const at = (await edges()).split(" ").filter(Boolean).map((p) => p.split(",").map(Number));
    if (at.length !== 1) return false;
    const [[x, y]] = at;
    const towards = (x - (here[0] - surface.left)) * 500 + (y - (here[1] - surface.top)) * -500;
    const top = (await page.run("document.querySelector('[data-part=head]').getBoundingClientRect().bottom")) - surface.top;
    return (x >= surface.width - 23 || y <= Math.max(0, top) + 23) && towards > 0;
  });
  delete live.beacons;
  canned.announce("live");
  await until("no marker at the edge once the beacon is gone", async () => (await edges()) === "");

  writtenAt = Date.now() - 3000;
  await page.refetch();
  await until("the live tier for a state file written 3 seconds ago", page.shows("live", "updated just now"));
  await until("the live tier gone stale with no new reply", async () => (await page.shows("last save")()) && (await readout()).includes("Was at:"));
  await expect("the adapter is offered to a player whose adapter has written", async () => !(await page.shows("follow along live")()));
  await expect("the status element does not say the live state stopped", page.shows("live stopped just now"));
  writtenAt = Date.now() - 3600e3;
  await page.refetch();
  await until("how long ago the live state stopped", page.shows("live stopped 1 hour ago"));
  writtenAt = null;
  await page.shot("specimen-live-stale");

  await page.size(1280, 800);
  await page.send("Page.navigate", { url: `${origin}/?quests=plain` });
  await until("the page with quests that open to nothing", page.shows("long way round"));
  await page.view("quests");
  await until("the quests with nothing to open", page.shows("find twelve shells"));
  await expect("a pane beside quests that open to nothing", async () => !(await page.run("!!document.querySelector('[data-part=quests] [data-part=pane]')")));
  await expect("quests with no pane narrower than the page", async () => (await page.run("document.querySelector('[data-part=quest-group]').getBoundingClientRect().width")) > 1000);
  await page.shot("specimen-quests-plain-1280");

  page.clean();
  console.log("ok: the glossary's views, the library build, the frame's own checks, the status element, Base UI's tabs, select, collapsible, toggle group, popover and switch on Preact by pointer and keyboard, the map's legend, picking, zoom and recentre on both grounds, an empty view, collections that open and stay open, icons with a detail in a popover, the missing names behind a switch, the inventory's cards, rows and slots, an icon beside its name kept from a screen reader, quests that open under their row or in a pane, and no pane when none opens, lists chosen by keyboard, a character's traits, a full one marked done and a value named for a screen reader, tree and perks, the unavailable and building notices, the offer and the saves tier, in two looks; and on the live tier, one view from two documents and events, a map that follows, glides, teleports and turns, its readout, Base UI's popover for the pin, a legend that shows and hides, labels from close up, tiles that carry their picture, and a state that goes stale with no new reply");
} finally {
  stop();
}
