// The smoke harness every client on the frame uses: a canned hub that serves the built client and
// the replies a test chooses, a headless Chromium driven over the DevTools protocol, and
// checkFrame, the checks every client gets for nothing. Set CHROMIUM to pick the browser (else
// chromium, then google-chrome-stable) and SMOKE_SHOTS=<folder> to keep a screenshot of each step.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { VIEWS } from "../src/views.ts";

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".svg": "image/svg+xml" };

export async function until(what, check, tries = 100) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const value = await check();
      if (value) return value;
    } catch (e) {
      last = e;
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

const FOLDER = "/game";

// handle(url, req) answers a document with { status, body, headers }, the body JSON, text or bytes,
// or leaves it to the files in dist by returning nothing. While hub.down is set, every document's
// connection is dropped, as when the hub cannot be reached. Unless handle answers it, `events` is a
// stream on which hub.announce(name) says the state file `name` changed, returning how many pages
// heard it, and which pings every 5 seconds, as the hub's does. hub.silence() makes the streams open
// now go quiet without closing, as a connection that died unseen does; hub.opened counts them.
// The page is served under FOLDER, as the hub serves a client under /<id>/, and handle sees each
// URL without it; a URL that leaves the folder is still answered, so the page goes on, and start
// counts it a fault.
function serve(dist, handle) {
  const streams = new Set();
  const hub = { down: false, requests: [], opened: 0, announce: (name) => (streams.forEach((s) => s.write(`data: ${name}\n\n`)), streams.size), silence: () => streams.clear() };
  setInterval(() => streams.forEach((s) => s.write("event: ping\ndata: keepalive\n\n")), 5000).unref();
  const server = createServer(async (req, res) => {
    // The hub sends /<id> on to /<id>/, so a test that leaves off the slash still finds the page.
    if (req.url === FOLDER || req.url.startsWith(`${FOLDER}?`)) return res.writeHead(301, { location: `${FOLDER}/${req.url.slice(FOLDER.length)}` }).end();
    const url = new URL(req.url.startsWith(`${FOLDER}/`) ? req.url.slice(FOLDER.length) : req.url, "http://localhost");
    const reply = await handle?.(url, req);
    if (!reply && url.pathname === "/events") {
      if (hub.down) return req.socket.destroy();
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }).write(": open\n\n");
      streams.add(res);
      hub.opened++;
      return req.on("close", () => streams.delete(res));
    }
    if (reply) {
      hub.requests.push(url.pathname + url.search);
      if (hub.down) return req.socket.destroy();
      const body = typeof reply.body === "string" || Buffer.isBuffer(reply.body) ? reply.body : JSON.stringify(reply.body);
      return res.writeHead(reply.status ?? 200, { "content-type": "application/json", ...reply.headers }).end(body);
    }
    const file = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    readFile(join(dist, file)).then(
      (body) => res.writeHead(200, { "content-type": types[extname(file)] ?? "application/json" }).end(body),
      () => res.writeHead(404).end(),
    );
  });
  // Port 0: the system picks a free one, so checks in two checkouts at once never meet.
  return new Promise((ready) => server.listen(0, "127.0.0.1", () => ready({ hub, server, origin: `http://127.0.0.1:${server.address().port}${FOLDER}` })));
}

async function launch(profile, env) {
  const args = ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=412,915", "about:blank"];
  for (const binary of process.env.CHROMIUM ? [process.env.CHROMIUM] : ["chromium", "google-chrome-stable"]) {
    const child = spawn(binary, args, { stdio: "ignore", env: { ...process.env, ...env } });
    const started = await new Promise((done) => {
      child.once("spawn", () => done(true));
      child.once("error", () => done(false));
    });
    if (started) return child;
  }
  throw new Error("no browser found: set CHROMIUM to a chromium binary");
}

// A test that would pass without having run checkFrame, or with a fault since its last clean(),
// fails instead as the process ends.
const pages = [];
let framed = false;
const checkAtExit = (code) => {
  if (code !== 0) return;
  const unseen = pages.flatMap((p) => p.faults);
  if (!framed) console.error("the smoke test never ran checkFrame, the checks every client on the frame passes: run it once the page is drawn (clients/frame/README.md)");
  if (unseen.length) console.error(`the page had faults after the test's last page.clean():\n${unseen.join("\n")}`);
  if (!framed || unseen.length) process.exitCode = 1;
};

const ROOT = join(import.meta.dirname, "../../..");
const FRAME = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));

// Each module a client's source names, with the file that names it.
function imports(folder) {
  const src = join(folder, "src");
  if (!existsSync(src)) return [];
  return readdirSync(src, { recursive: true })
    .filter((f) => /\.(m?[jt]sx?|css)$/.test(f))
    .flatMap((f) => [...readFileSync(join(src, f), "utf8").matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => [join(src, f), m[1]]));
}

// What CONTRIBUTING.md asks of a client's own files, checked before the browser opens, so that a
// mistake there fails at once and says which rule it breaks.
export function checkClient(folder) {
  const broken = [];
  const pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  const preact = FRAME.devDependencies.preact;
  if (deps.preact !== preact) broken.push(`package.json: preact is ${deps.preact ?? "missing"}, and a client depends on preact ${preact}, the version the frame names in its own devDependencies and is checked on`);
  const react = readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8").match(/^  (react(?:-dom)?@[^:(]+):/m);
  if (react) broken.push(`pnpm-lock.yaml: ${react[1]} is installed, and React itself never is, so that an import which slips past the aliases to Preact fails the build`);
  for (const [name, version] of Object.entries(deps)) {
    const link = join(folder, "node_modules", name);
    if (!/^(workspace|link|file):/.test(version) || !existsSync(link)) continue;
    const at = realpathSync(link);
    if (!at.startsWith(join(ROOT, "clients") + sep)) broken.push(`package.json: ${name} is ${version}, which is ${relative(ROOT, at)}: clients share code only through clients/, never with each other`);
  }
  for (const [file, name] of imports(folder)) {
    const to = name.startsWith(".") && resolve(dirname(file), name);
    if (to && !to.startsWith(folder + sep) && !to.startsWith(join(ROOT, "clients") + sep)) broken.push(`${relative(ROOT, file)} imports ${name}: clients share code only through clients/, never with each other`);
    if (/^preact(\/|$)/.test(name)) broken.push(`${relative(ROOT, file)} imports ${name}: a client imports React's names, such as react and react-dom/client, which its build points at Preact, so that it runs on React by dropping the aliases`);
  }
  for (const lockfile of ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "npm-shrinkwrap.json"]) {
    if (existsSync(join(folder, lockfile))) broken.push(`${lockfile}: a client has no lockfile of its own; pnpm install at the root keeps the one pnpm-lock.yaml there`);
  }
  // The frame builds its specimen from its own vite.mjs.
  const config = readdirSync(folder).find((f) => /^vite\.config\.[cm]?[jt]s$/.test(f)) ?? "vite.config.ts";
  if (pkg.name !== FRAME.name && !(existsSync(join(folder, config)) && /["']@gbsp\/frame\/vite["']/.test(readFileSync(join(folder, config), "utf8")))) broken.push(`${config}: a client takes its build settings from the frame, which point React's names at Preact: import { client } from "@gbsp/frame/vite" and export default defineConfig(client({ id, documents }))`);
  if (broken.length) throw new Error(`${relative(ROOT, folder)} breaks the rules for clients in CONTRIBUTING.md:\n${broken.join("\n")}`);
}

export async function start({ dist, handle, path = "/", env }) {
  // Only a test that opens a page is held to this, not a script that borrows until.
  process.off("exit", checkAtExit).on("exit", checkAtExit);
  checkClient(resolve(dirname(dist)));
  const { hub, server, origin } = await serve(dist, handle);
  const work = mkdtempSync(join(tmpdir(), "gbsp-smoke-"));
  let browser;
  const stop = () => {
    browser?.kill();
    server.close();
    server.closeAllConnections();
    // A browser just killed can still be writing its profile, and a failure here would hide the
    // test's own when a check fails within a second or two.
    rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  };
  try {
    browser = await launch(join(work, "profile"), env);
    // Chromium writes the port it chose for its debugger into the profile.
    const debugPort = await until("the browser's debugging port", () => readFileSync(join(work, "profile", "DevToolsActivePort"), "utf8").split("\n")[0]);
    const target = await until("a page", async () => (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" })).json());
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((open) => (socket.onopen = open));
    let nextId = 0;
    const pending = new Map();
    // A fault whatever the page looks like: a console error, an uncaught exception or rejection,
    // anything asked of another origin, since the hub is on a home network with maybe no internet,
    // and anything asked outside the page's folder, which the hub would not send to this game.
    const faults = [];
    const asked = (url) => {
      if (!/^https?:/.test(url) || url.startsWith(`${origin}/`)) return;
      const { origin: other, pathname } = new URL(url);
      if (other !== new URL(origin).origin) return faults.push(`asked another origin: ${url}`);
      // The browser asks for this itself, whatever the page holds.
      if (pathname === "/favicon.ico" || pathname === FOLDER) return;
      faults.push(`asked ${pathname}, outside the page's folder: the hub serves a client under /<id>/, so its URLs are relative, such as fetch("state"), with the base "./" that @gbsp/frame/vite sets`);
    };
    const watch = {
      "Runtime.consoleAPICalled": ({ type, args }) => type === "error" && faults.push(`console error: ${args.map((a) => a.value ?? a.description).join(" ")}`),
      "Runtime.exceptionThrown": ({ exceptionDetails: d }) => faults.push(`uncaught: ${d.exception?.description ?? d.text}`),
      "Network.requestWillBeSent": ({ request: { url } }) => asked(url),
    };
    socket.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.method) watch[msg.method]?.(msg.params);
      else pending.get(msg.id)?.(msg);
    };
    const send = (method, params) =>
      new Promise((done, fail) => {
        pending.set(++nextId, (msg) => (msg.error ? fail(new Error(`${method}: ${msg.error.message}`)) : done(msg.result)));
        socket.send(JSON.stringify({ id: nextId, method, params }));
      });
    // A const at the page's top level throws the second time, so every expression runs in a block.
    const run = async (expression) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `{ ${expression} }`, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
      return result.value;
    };
    // innerText follows text-transform, so every match ignores case.
    const text = async () => (await run("document.body.innerText")).toLowerCase();
    const page = {
      send,
      run,
      text,
      shows: (...needles) => async () => {
        const all = await text();
        return needles.every((n) => all.includes(n.toLowerCase()));
      },
      size: (width, height, scale = 2) => (page.width = width) && send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: width < 900 }),
      // A pointer's press and release on the middle of the element, as a finger or a mouse gives:
      // Base UI opens some things on the press, so a click() alone would not do.
      click: async (selector) => {
        const [x, y] = await run(`(() => {
          const e = document.querySelector(${JSON.stringify(selector)});
          if (!e) throw new Error("nothing matches ${selector.replaceAll('"', "'")}");
          e.scrollIntoView({ block: "nearest", inline: "nearest" });
          const r = e.getBoundingClientRect();
          return [r.left + r.width / 2, r.top + r.height / 2];
        })()`);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1, pointerType: "mouse" });
      },
      // Enter carries its text, or a focused button would not be pressed.
      key: async (key, code = key) => {
        for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: { ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, Home: 36, End: 35, Escape: 27, Enter: 13, " ": 32 }[key] ?? 0, ...(type === "keyDown" && { Enter: { text: "\r" }, " ": { text: " " } }[key]) });
      },
      // Fetches again now, as the page does when it becomes visible.
      refetch: () => run("document.dispatchEvent(new Event('visibilitychange'))"),
      reload: () => send("Page.reload"),
      view: (word) => run(`[...document.querySelectorAll('[data-part=tab]')].find((t) => t.textContent.toLowerCase() === ${JSON.stringify(word.toLowerCase())}).click()`),
      selected: () => run("document.querySelector('[data-part=tab][aria-selected=true]')?.textContent.toLowerCase() ?? ''"),
      sideways: async (view) => {
        // On a phone the browser widens the page to hold what overflows, so innerWidth grows too.
        const [scroll, inner] = await run("[document.documentElement.scrollWidth, innerWidth]");
        if (scroll <= page.width && inner <= page.width) return;
        // What reaches past the edge from inside something that does not, outside any box that scrolls
        // or clips, as a row of tabs does.
        const past = await run(`(() => {
          const out = (e) => e.getBoundingClientRect().right > ${page.width} + 0.5;
          const free = (e) => { for (e = e.parentElement; e; e = e.parentElement) if (getComputedStyle(e).overflowX !== 'visible') return false; return true; };
          return [...new Set([...document.querySelectorAll('body *')].filter((e) => out(e) && !out(e.parentElement) && free(e)).map((e) => e.dataset.part || e.tagName.toLowerCase()))];
        })()`);
        throw new Error(`the page scrolls sideways at ${page.width} wide${view ? ` in the ${view} view` : ""}: it is ${scroll} wide${past.length ? `, as ${past.join(", ")} ${past.length > 1 ? "reach" : "reaches"} past the edge` : ""}`);
      },
      shot: async (name) => {
        if (!process.env.SMOKE_SHOTS) return;
        mkdirSync(process.env.SMOKE_SHOTS, { recursive: true });
        await sleep(300);
        const { data } = await send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(process.env.SMOKE_SHOTS, `${name}.png`), Buffer.from(data, "base64"));
      },
      // Every fault seen since the browser opened, across reloads; a test that makes one on purpose
      // takes it out.
      faults,
      clean: () => {
        if (faults.length) throw new Error(`the page had faults:\n${faults.join("\n")}`);
      },
    };
    pages.push(page);
    // Watched from before the first load, so a fault while the page starts is seen too.
    await send("Runtime.enable");
    await send("Network.enable");
    await send("Page.navigate", { url: `${origin}${path}` });
    return { page, hub, stop, origin };
  } catch (e) {
    stop();
    throw e;
  }
}

// Where everything in the head is, to the hundredth of a pixel: the status element's content, the
// tabs and the top of the notices. The status element's outline is left out: it is what changes shape.
// A tab is placed within its row, which scrolls sideways to show the chosen tab when the row outgrows
// a phone; that scrolling is wanted, not the head moving.
const HEAD = `JSON.stringify([...document.querySelectorAll('[data-part=status-body], [data-part=status-body] *, [data-part=tab], [data-part=notices]')].filter((e) => e.checkVisibility()).map((e) => {
  const r = e.getBoundingClientRect();
  const left = r.left + (e.dataset?.part === 'tab' ? e.parentElement.scrollLeft : 0);
  return [e.dataset?.part || e.tagName, e.dataset?.part === 'notices' ? [r.left, r.top] : [left, r.top, r.width, r.height].map((v) => Math.round(v * 100) / 100)];
}))`;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A part the head holds more than once, such as a tab, is named with its place among them.
const named = (record) => new Map(record.map(([part, box], i) => [record.filter(([p]) => p === part).length > 1 ? `${part} ${record.slice(0, i).filter(([p]) => p === part).length + 1}` : part, box]));

// How the head's parts differ between two records, such as "name: width 182.98 → 199.86".
function moved(before, now, when) {
  const [was, is] = [named(before), named(now)];
  const changes = [
    ...[...was].flatMap(([part, box]) => (is.has(part) ? box.flatMap((v, i) => (v === is.get(part)[i] ? [] : [`${part}: ${["x", "y", "width", "height"][i]} ${v} → ${is.get(part)[i]}`])) : [`${part} went`])),
    ...[...is.keys()].filter((part) => !was.has(part)).map((part) => `${part} appeared`),
  ];
  return changes.length ? [`${when}, ${changes.join(", ")}`] : [];
}

const OUTLINE = "[document.querySelector('[data-part=status]').dataset.shape, document.querySelector('[data-part=status-outline]').getBoundingClientRect().width, document.querySelector('[data-part=status]').clientWidth]";

// Changes view and returns the status element's shape and outline on each side, having checked
// that nothing in the head moved, mid-change or after it.
async function change(page, from, to, where) {
  await page.view(from);
  // A page view scrolled to its end is the hardest case for a sticky head.
  await page.run("scrollTo(0, document.documentElement.scrollHeight)");
  await sleep(400);
  const before = JSON.parse(await page.run(HEAD));
  const [, fromWidth] = await page.run(OUTLINE);
  await page.view(to);
  await sleep(60);
  const during = JSON.parse(await page.run(HEAD));
  const animating = await page.run("document.querySelector('[data-part=status-outline]').getAnimations().some((a) => a.effect?.getKeyframes().some((k) => 'width' in k))");
  await sleep(400);
  const after = JSON.parse(await page.run(HEAD));
  const [toShape, toWidth, headWidth] = await page.run(OUTLINE);
  if (!same(before, during) || !same(before, after)) throw new Error(`${where}, the head moved when the view changed from ${from} to ${to}: ${[...moved(before, during, "during the change"), ...moved(before, after, "after it")].join("; ")}`);
  return { fromWidth, toShape, toWidth, headWidth, animating };
}

// Page-side: paint turns any colour CSS gives into sRGB bytes and an alpha, and look writes one as
// #rrggbb with the look's properties that hold it, so that a message says which one to change.
const COLOURS = `
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const paint = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const root = getComputedStyle(document.documentElement);
  const look = (c) => {
    const holds = ['--frame-text', '--frame-muted', '--frame-accent', '--frame-alert', '--frame-surface', '--frame-bg', '--frame-selected', '--frame-selected-bg', '--frame-selected-text'].filter((p) => {
      const v = root.getPropertyValue(p).trim();
      return v && CSS.supports('color', v) && paint(v).slice(0, 3).every((x, i) => x === Math.round(c[i]));
    });
    return '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') + (holds.length ? ' (' + holds.join(', ') + ')' : '');
  };
`;

// Page-side: text in the shown view, on screen now, under 4.5 to 1, the floor the frame's README sets.
// Only text whose colours are known for sure counts: under it, at the middle of each of its lines,
// lie only it and its ancestors, down to the first opaque background, with no picture, gradient,
// opacity, filter or blend on the way; and it is not dimmed as out of reach.
const UNREADABLE = `(() => {
  ${COLOURS}
  const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const plains = new Map();
  const plain = (e) => {
    if (!e) return true;
    if (plains.has(e)) return plains.get(e);
    const s = getComputedStyle(e);
    const painted = (q) => !['none', 'normal'].includes(q.content) && (q.backgroundColor !== 'rgba(0, 0, 0, 0)' || q.backgroundImage !== 'none' || q.borderImageSource !== 'none');
    const is = s.opacity === '1' && s.filter === 'none' && s.mixBlendMode === 'normal' && s.maskImage === 'none' && !painted(getComputedStyle(e, '::before')) && !painted(getComputedStyle(e, '::after')) && plain(e.parentElement);
    plains.set(e, is);
    return is;
  };
  const back = (e, x, y) => {
    const stack = document.elementsFromPoint(x, y);
    if (stack[0] !== e) return null;
    const layers = [];
    for (const u of stack) {
      const s = getComputedStyle(u), r = u.getBoundingClientRect();
      if (!u.contains(e) || x < r.left || x > r.right || y < r.top || y > r.bottom || s.backgroundImage !== 'none' || s.borderImageSource !== 'none' || s.backdropFilter !== 'none' || s.backgroundClip !== 'border-box') return null;
      const c = paint(s.backgroundColor);
      if (c[3] > 0) layers.unshift(c);
      if (c[3] === 1) return layers.reduce((under, c) => over(c, under), c);
    }
    return null;
  };
  const label = (e) => { const p = e.closest('[data-part]'); return p === e ? p.dataset.part : (p ? p.dataset.part + ' ' : '') + e.tagName.toLowerCase(); };
  const low = [];
  const texts = document.createTreeWalker(document.querySelector('[data-part=view]:not([hidden])'), NodeFilter.SHOW_TEXT);
  for (let t; (t = texts.nextNode()); ) {
    const e = t.parentElement;
    if (!t.textContent.trim() || e.closest('svg, canvas, [inert], :disabled, [aria-disabled=true], [data-dim], [data-locked], [data-state=locked], [data-part=level]:not([data-have])') || !e.checkVisibility({ visibilityProperty: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    const points = [...range.getClientRects()].filter((r) => r.width && r.height).map((r) => [r.left + r.width / 2, r.top + r.height / 2]).filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
    if (!points.length || !plain(e)) continue;
    const backs = points.map(([x, y]) => back(e, x, y));
    const fill = paint(getComputedStyle(e).webkitTextFillColor);
    if (backs.some((b) => !b) || fill[3] === 0) continue;
    const worst = backs.map((b) => [ratio(over(fill, b), b), over(fill, b), b]).sort(([a], [b]) => a - b)[0];
    const text = e.textContent.trim().replace(/\\s+/g, ' ');
    if (worst[0] < 4.5) low.push([label(e), text.length > 60 ? text.slice(0, 59) + '…' : text, worst[0], look(worst[1]), look(worst[2])]);
  }
  return low;
})()`;

const ORDER = VIEWS.map((v) => v.toLowerCase());

// Every client on the frame passes these. fill is a view that fills the screen and other one that
// needs the page; both are tab names. A game with no view that fills the screen leaves fill out, and
// one with a single view has no tabs to check. unlisted names views a test means to leave out of the
// glossary, as the specimen does to check where the frame puts them.
export async function checkFrame({ page, hub }, { fill, page: other, unlisted = [] }) {
  if (!(await page.run("!!document.querySelector('[data-part=head]')"))) throw new Error("the page has no frame: a client renders Frame from @gbsp/frame (see clients/frame/README.md)");
  const tabs = await page.run("[...document.querySelectorAll('[data-part=tab]')].map((t) => t.textContent.toLowerCase())");
  const strange = tabs.filter((t) => !ORDER.includes(t) && !unlisted.includes(t));
  if (strange.length) throw new Error(`views named with a word that is not in the glossary's "Views" list: ${strange}. Use the word there that means what the view shows, whatever the game calls it, or add one there and to clients/frame/src/views.ts`);
  const rank = (t) => (t === "links" ? Infinity : ORDER.includes(t) ? ORDER.indexOf(t) : ORDER.length);
  if (!tabs.every((t, i) => i === 0 || rank(tabs[i - 1]) <= rank(t))) throw new Error(`the tabs are out of order: ${tabs}`);
  if ((tabs.length < 2) !== !(await page.run("document.querySelector('[data-part=tabs]').checkVisibility()"))) throw new Error(`${tabs.length} views, and the tabs are ${tabs.length < 2 ? "shown" : "hidden"}`);

  await page.size(412, 915);
  await page.view(tabs[0]);
  await page.run("document.querySelector('[data-part=tab][aria-selected=true]').focus()");
  const focused = () => page.run("document.activeElement?.textContent.toLowerCase()");
  for (const [key, expected] of tabs.length > 1 ? [["ArrowRight", tabs[1]], ["End", tabs.at(-1)], ["ArrowRight", tabs[0]], ["ArrowLeft", tabs.at(-1)], ["Home", tabs[0]]] : []) {
    await page.key(key);
    if ((await page.selected()) !== expected || (await focused()) !== expected) throw new Error(`${key} on the tabs selects ${await page.selected()} with focus on ${await focused()}, not ${expected}`);
  }
  if ((await page.run("document.querySelectorAll('[data-part=tab][tabindex=\"0\"]').length")) !== 1) throw new Error("more than one tab is in the tab order");
  if ((await page.run("document.querySelectorAll('[role=tabpanel]:not([hidden])').length")) !== 1) throw new Error("more than one view is shown");
  const unnamed = await page.run("[...document.querySelectorAll('[data-part=tab]')].filter((t) => document.getElementById(t.getAttribute('aria-controls'))?.getAttribute('aria-labelledby') !== t.id).map((t) => t.textContent)");
  if (unnamed.length) throw new Error(`tabs and their views do not name each other: ${unnamed}`);

  await page.view(other);
  await page.reload();
  await until("the remembered view after a reload", async () => (await page.selected()) === other);
  await until("the status element filled in", async () => (await page.run("document.querySelector('[data-part=age]')?.textContent ?? ''")) !== "");

  const fontSize = await page.run("parseFloat(getComputedStyle(document.body).fontSize)");
  if (fontSize < 16) throw new Error(`body text is ${fontSize}px, and the floor is 16px: a game's look sets it with --frame-size (clients/frame/README.md, "A game's look")`);
  const short = await page.run("[...document.querySelectorAll('[data-part=head] button')].filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 44).map((b) => b.dataset.part || b.tagName)");
  if (short.length) throw new Error(`controls under 44 pixels tall: ${short}`);
  const low = await page.run(`(() => {
    ${COLOURS}
    const rgb = (c) => c.match(/[\\d.]+/g).map(Number);
    const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const back = (e) => {
      if (e.closest('[data-part=status]')) return rgb(getComputedStyle(document.querySelector('[data-part=status-outline]')).backgroundColor);
      for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] !== 0) return c; }
      return rgb(getComputedStyle(document.documentElement).backgroundColor);
    };
    return [...document.querySelectorAll('[data-part=status-line] > *, [data-part=summary], [data-part=offer-trigger], [data-part=stopped], [data-part=tab], [data-part=notice]')].filter((e) => e.checkVisibility() && e.textContent).map((e) => {
      const [a, b] = [lum(rgb(getComputedStyle(e).color)), lum(back(e))];
      return [e.dataset.part, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), look(rgb(getComputedStyle(e).color)), look(back(e))];
    }).filter(([, ratio]) => ratio < 4.5);
  })()`);
  if (low.length) throw new Error(`text in the head under 4.5 to 1 contrast: ${low.map(([part, ratio, ink, back]) => `${part} ${ratio.toFixed(2)} to 1, ${ink} on ${back}`).join("; ")}`);
  // elementsFromPoint passes over what lets pointers through, as the head over a full-screen view does.
  await page.run("document.head.append(Object.assign(document.createElement('style'), { id: 'gbsp-smoke-hits', textContent: '*, *::before, *::after { pointer-events: auto !important }' }))");
  const unreadable = new Map();
  for (const view of tabs.length ? tabs : [null]) {
    if (view) await page.view(view);
    await sleep(300);
    for (let y = 0; ; y += 400) {
      const [at, end] = await page.run(`scrollTo({ top: ${y}, behavior: "instant" }); [scrollY, document.documentElement.scrollHeight - innerHeight]`);
      for (const [part, text, ratio, ink, back] of await page.run(UNREADABLE)) unreadable.set(`${view} ${part} ${text}`, `${view ? `the ${view} view` : "the view"}, ${part} "${text}": ${ratio.toFixed(2)} to 1, ${ink} on ${back}`);
      if (at >= end || at < y) break;
    }
    await page.run(`scrollTo({ top: 0, behavior: "instant" })`);
  }
  await page.run("document.getElementById('gbsp-smoke-hits').remove()");
  if (unreadable.size) throw new Error(`text in a view under 4.5 to 1 contrast, the floor in clients/frame/README.md, "A game's look":\n${[...unreadable.values()].join("\n")}`);

  for (const [width, height] of fill ? [[412, 915], [1280, 800]] : []) {
    await page.size(width, height);
    const where = `at ${width} wide`;
    for (const [from, to] of [[other, fill], [fill, other]]) {
      const c = await change(page, from, to, where);
      const [line, card] = to === fill ? [c.fromWidth, c.toWidth] : [c.toWidth, c.fromWidth];
      if (c.toShape !== (to === fill ? "card" : "line")) throw new Error(`${where}, the status element is a ${c.toShape} over ${to}`);
      if (Math.abs(line - card) > 1 && !c.animating) throw new Error(`${where}, the outline's width does not animate from ${from} to ${to}`);
      if (Math.abs(line - c.headWidth) > 1) throw new Error(`${where}, the line does not span the head: ${line} of ${c.headWidth}`);
      if (card > line + 0.5 || (width > 900 && card > line - 1)) throw new Error(`${where}, the card is not narrower than the line: ${card} against ${line}`);
    }
  }

  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  if (fill) {
    await page.view(fill);
    if (await page.run("document.querySelector('[data-part=status-outline]').getAnimations().length > 0")) throw new Error("with reduced motion, the change of shape is still animated");
  }
  for (const view of tabs.length ? tabs : [null]) {
    if (view) await page.view(view);
    await sleep(300);
    const moving = await page.run("[...new Set(document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.effect?.target?.dataset?.part || a.effect?.target?.tagName))]");
    if (moving.length) throw new Error(`with reduced motion, these still animate in ${view ? `the ${view} view` : "the page"}: ${moving}`);
  }
  await page.send("Emulation.setEmulatedMedia", { features: [] });

  await page.size(360, 740);
  for (const view of tabs) {
    await page.view(view);
    await sleep(200);
    await page.sideways(view);
  }

  await page.size(412, 915);
  await page.view(other);
  hub.down = true;
  await page.refetch();
  await until("the notice that the hub cannot be reached", page.shows("cannot reach the hub", "showing the last result", "check now"));
  hub.down = false;
  await page.click("[data-part=check]");
  await until("the notice to clear", async () => !(await page.shows("cannot reach the hub")()));
  page.clean();
  framed = true;
}
