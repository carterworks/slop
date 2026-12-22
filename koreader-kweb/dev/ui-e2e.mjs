#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_FILE = path.join(HERE, "..", "kweb.koplugin", "web", "index.html");
const COVER_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"><rect width="40" height="60" fill="#33556f"/><rect x="8" y="10" width="24" height="3" fill="#eef3f6"/></svg>'
);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function initialBooks() {
  return [
    { path: "alpha.epub", name: "alpha.epub", title: "Alpha Book", author: "Ada Example", series: "Test Series", format: "epub", size: 123456, cover: "cover.svg" },
    { path: "beta.pdf", name: "beta.pdf", title: "Beta Manual", author: "Bob Brown", series: "", format: "pdf", size: 234567 },
    { path: "gamma.epub", name: "gamma.epub", title: "Gamma Story", author: "Cara Cole", series: "", format: "epub", size: 345678, cover: "missing.svg" },
    { path: "delta.cbz", name: "delta.cbz", title: "Delta Comics", author: "Dan Dare", series: "", format: "cbz", size: 456789 },
    { path: "epsilon.azw3", name: "epsilon.azw3", title: "Epsilon Essays", author: "Eve Ellis", series: "", format: "azw3", size: 567890 }
  ];
}

function initialSettings() {
  return [
    { key: "copt_font_size", label: "Font Size", group: "Text layout", kind: "select", value: 16, options: [12, 16, 20, 22].map(value => ({ value, label: String(value) })) },
    { key: "copt_line_spacing", label: "Line Spacing", group: "Text layout", kind: "number", value: 100, min: 50, max: 200, step: 1, unit: "%" },
    { key: "kopt_page_margin", label: "Margin", group: "PDF / page", kind: "number", value: 0.1, min: 0, max: 1.5, step: 0.01, unit: "pt" },
    { key: "set_night_mode", label: "Night mode", group: "Screen", kind: "select", value: false, options: [{ value: false, label: "Off" }, { value: true, label: "On" }] },
    { key: "set_frontlight", label: "Frontlight", group: "Device", kind: "number", value: 10, min: 0, max: 24, step: 1, unit: "" },
    { key: "set_reverse_sorting", label: "Reverse sorting", group: "General", kind: "select", value: false, options: [{ value: false, label: "Off" }, { value: true, label: "On" }] }
  ];
}

let fixture = { books: initialBooks(), settings: initialSettings(), uploads: [], deletes: [], actions: [], settingPosts: [] };
let failNextSetting = false;

function resetFixture() {
  fixture = { books: initialBooks(), settings: initialSettings(), uploads: [], deletes: [], actions: [], settingPosts: [] };
  failNextSetting = false;
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(body);
}

function sendText(res, status, value) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end(value);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function parseUpload(body, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || "");
  if (!match) return null;
  const boundary = match[1] || match[2];
  const delimiter = Buffer.from("--" + boundary);
  let start = body.indexOf(delimiter);
  if (start < 0) return null;
  start += delimiter.length;
  if (body.subarray(start, start + 2).toString() === "--") return null;
  if (body[start] === 13 && body[start + 1] === 10) start += 2;
  const headerEnd = body.indexOf("\r\n\r\n", start);
  if (headerEnd < 0) return null;
  const headers = body.subarray(start, headerEnd).toString("utf8");
  const filename = /filename="([^"]*)"/i.exec(headers)?.[1];
  if (!filename) return null;
  const dataStart = headerEnd + 4;
  const next = body.indexOf(Buffer.from("\r\n--" + boundary), dataStart);
  if (next < 0) return null;
  return { filename, data: body.subarray(dataStart, next) };
}

const pageHtml = fs.readFileSync(PAGE_FILE);
const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = requestUrl.pathname;

  if (pathname === "/" || pathname === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(pageHtml);
    return;
  }

  if (pathname === "/api/books") return sendJson(res, 200, fixture.books);
  if (pathname === "/api/status") {
    return sendJson(res, 200, {
      ip: "127.0.0.1", wifi: "connected", battery: 82, books: fixture.books.length,
      memory: { rss_kb: 29696, lua_kb: 8192 },
      version: "fixture", root: "/fixture/documents"
    });
  }

  if (pathname === "/api/cover") {
    if (requestUrl.searchParams.get("c") === "cover.svg") {
      res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" });
      res.end(COVER_SVG);
      return;
    }
    return sendText(res, 404, "no cover");
  }

  if (pathname === "/api/settings") {
    if (req.method === "GET") return sendJson(res, 200, { items: fixture.settings });
    if (req.method !== "POST") return sendText(res, 405, "POST only");
    let body;
    try { body = JSON.parse((await readBody(req)).toString("utf8")); }
    catch { return sendText(res, 400, "bad json"); }
    const item = fixture.settings.find(entry => entry.key === body?.key);
    if (!item) return sendText(res, 400, "unknown setting");
    if (failNextSetting) {
      failNextSetting = false;
      return sendText(res, 500, "fixture failure");
    }
    if (item.kind === "number") {
      const value = Number(body.value);
      if (!Number.isFinite(value)) return sendText(res, 400, "not a number");
      item.value = Math.max(item.min, Math.min(item.max, value));
    } else if (item.kind === "select") {
      const chosen = item.options.find(option => String(option.value) === String(body.value));
      if (!chosen) return sendText(res, 400, "not an option");
      item.value = chosen.value;
    } else {
      return sendText(res, 400, "unsupported setting");
    }
    fixture.settingPosts.push({ key: item.key, value: item.value });
    return sendJson(res, 200, { ok: true, items: fixture.settings });
  }

  if (pathname === "/api/upload") {
    if (req.method !== "POST") return sendText(res, 405, "POST only");
    const upload = parseUpload(await readBody(req), req.headers["content-type"]);
    if (!upload) return sendText(res, 400, "no file");
    const filename = path.basename(upload.filename).replace(/[\\/]/g, "");
    const format = (filename.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
    if (!["epub", "pdf", "mobi", "azw3", "azw", "cbz", "fb2", "txt", "kfx"].includes(format)) {
      return sendText(res, 400, "unsupported type");
    }
    if (fixture.books.some(book => book.path === filename)) {
      return sendText(res, 409, "already exists");
    }
    fixture.books.push({
      path: filename, name: filename,
      title: filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || filename,
      author: "", series: "", format, size: upload.data.length
    });
    fixture.uploads.push({ name: filename, size: upload.data.length });
    return sendJson(res, 200, { saved: [filename] });
  }

  if (pathname === "/api/delete") {
    if (req.method !== "POST") return sendText(res, 405, "POST only");
    let body;
    try { body = JSON.parse((await readBody(req)).toString("utf8")); }
    catch { return sendText(res, 400, "bad json"); }
    const index = fixture.books.findIndex(book => book.path === body?.path);
    if (index >= 0) fixture.books.splice(index, 1);
    fixture.deletes.push(body?.path);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === "/api/action") {
    if (req.method !== "POST") return sendText(res, 405, "POST only");
    let body;
    try { body = JSON.parse((await readBody(req)).toString("utf8")); }
    catch { return sendText(res, 400, "bad json"); }
    fixture.actions.push(body?.action);
    return sendJson(res, 200, { ok: true });
  }

  return sendText(res, 404, "not found");
});

function findChrome() {
  const candidates = [process.env.CHROME, "chromium", "chromium-browser", "google-chrome", "google-chrome-stable"].filter(Boolean);
  const directories = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const candidate of candidates) {
    if (candidate.includes(path.sep)) {
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {}
      continue;
    }
    for (const directory of directories) {
      const binary = path.join(directory, candidate);
      try {
        fs.accessSync(binary, fs.constants.X_OK);
        return binary;
      } catch {}
    }
  }
  return null;
}

async function waitForDevtools(userDataDir) {
  const file = path.join(userDataDir, "DevToolsActivePort");
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      const contents = fs.readFileSync(file, "utf8").trim().split("\n");
      if (contents.length >= 2) return { port: Number(contents[0]), wsPath: contents[1] };
    } catch {}
    await sleep(100);
  }
  throw new Error("Chromium did not expose DevToolsActivePort");
}

class Page {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      } else if (message.method === "Runtime.exceptionThrown") {
        this.errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      }
    };
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true, userGesture: true
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  }

  async navigate(url) {
    await this.send("Page.navigate", { url });
  }

  async setViewport(width, height, mobile) {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  }

  async setMedia(colorScheme, motion) {
    await this.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: colorScheme },
        { name: "prefers-reduced-motion", value: motion }
      ]
    });
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function waitFor(expression, description, timeout = 7000) {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeout) {
    try {
      const value = await page.evaluate(expression);
      if (value) return value;
      last = JSON.stringify(value);
    } catch (error) {
      last = error.message;
    }
    await sleep(60);
  }
  throw new Error(`Timed out: ${description}${last ? ` (last: ${last})` : ""}`);
}

async function waitForFixture(predicate, description, timeout = 9000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return;
    await sleep(50);
  }
  throw new Error(`Timed out: ${description}`);
}

async function open({ tab = "library", query = "", books, dark = false } = {}) {
  resetFixture();
  if (books !== undefined) fixture.books = books;
  const url = new URL(baseUrl);
  url.searchParams.set("e2e", String(++runId));
  if (query) url.searchParams.set("q", query);
  if (tab !== "library" && !query) url.hash = tab;
  await page.setViewport(1200, 900, false);
  await page.setMedia(dark ? "dark" : "light", "reduce");
  await page.navigate(url.href);
  await waitFor("document.readyState === 'complete'", "page load");
  if (tab === "settings" || query) {
    await waitFor("document.querySelectorAll('#settingGroups .set-group').length > 0", "settings rendered");
  } else if (tab === "upload") {
    await waitFor("document.querySelector('#panel-upload') && !document.querySelector('#panel-upload').hidden", "upload panel");
  } else {
    await waitFor("document.querySelector('#panel-library') && !document.querySelector('#panel-library').hidden", "library panel");
    const expected = books === undefined ? 5 : books.length;
    await waitFor(`document.querySelectorAll('#books .book').length === ${expected}`, "library books");
  }
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test("library renders status, real covers and fallbacks", async () => {
  await open();
  await waitFor("document.querySelector('#wifi').textContent === 'connected'", "status wifi");
  await waitFor("document.querySelector('#battery').textContent === '82%'", "status battery");
  await waitFor("document.querySelector('#mem').textContent === 'RAM 29 MB'", "status memory");
  assert.equal(await page.evaluate("document.querySelector('#count').textContent"), "5");
  assert.equal(await page.evaluate("document.querySelectorAll('#books .book').length"), 5);
  const metaLines = await page.evaluate(`[
    'alpha.epub', 'beta.pdf'
  ].map(path => [...document.querySelectorAll('.book')]
    .find(node => node.dataset.path === path).querySelector('p').textContent)`);
  assert.deepEqual(metaLines, ["Ada Example · Test Series · EPUB", "Bob Brown · PDF"]);

  await waitFor("document.querySelector('[data-path=\"alpha.epub\"] img')?.naturalWidth === 40", "real cover loaded");
  await waitFor("document.querySelector('[data-path=\"gamma.epub\"] .cover.art') !== null", "failed cover falls back");
  assert.equal(await page.evaluate("document.querySelector('[data-path=\"alpha.epub\"] img').getAttribute('fetchpriority')"), "high");
  assert.equal(await page.evaluate("document.querySelector('[data-path=\"alpha.epub\"] img').getAttribute('loading')"), "eager");
  assert.equal(await page.evaluate("document.querySelector('label[for=\"search\"]') !== null"), true);
  assert.equal(await page.evaluate("document.querySelector('ul#books') !== null"), true);
  assert.equal(await page.evaluate("document.querySelector('.skip').getAttribute('href')"), "#main");
  const fallbackTitles = await page.evaluate(`[
    'beta.pdf', 'gamma.epub', 'delta.cbz', 'epsilon.azw3'
  ].map(path => {
    const card = [...document.querySelectorAll('.book')].find(node => node.dataset.path === path);
    return card?.querySelector('.cover .cv-title')?.textContent || "";
  })`);
  assert.deepEqual(fallbackTitles, ["Beta Manual", "Gamma Story", "Delta Comics", "Epsilon Essays"]);
});

test("covers tilt with a fine pointer only when motion is allowed", async () => {
  await open();
  const coverSelector = '[data-path="alpha.epub"] .cover-tilt';
  const stageSelector = '[data-path="alpha.epub"] .cover-stage';

  const enter = `
    const stage = document.querySelector('${stageSelector}');
    const rect = stage.getBoundingClientRect();
    const options = { bubbles: true, pointerType: 'mouse', clientX: rect.left + rect.width * 0.8, clientY: rect.top + rect.height * 0.3 };
    stage.dispatchEvent(new PointerEvent('pointerenter', options));
    stage.dispatchEvent(new PointerEvent('pointermove', options));
  `;
  await page.evaluate(`(() => { ${enter} })()`);
  assert.equal(await page.evaluate(`document.querySelector('${stageSelector}').classList.contains('is-tilting')`), false);

  await page.setMedia("light", "no-preference");
  await waitFor("matchMedia('(prefers-reduced-motion: reduce)').matches === false", "motion enabled");
  const resting = await page.evaluate(`getComputedStyle(document.querySelector('${coverSelector}')).transform`);

  await page.evaluate(`(() => {
    const stage = document.querySelector('${stageSelector}');
    const rect = stage.getBoundingClientRect();
    stage.dispatchEvent(new PointerEvent('pointerenter', {
      bubbles: true, pointerType: 'touch',
      clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2
    }));
  })()`);
  assert.equal(await page.evaluate(`document.querySelector('${stageSelector}').classList.contains('is-tilting')`), false);

  await page.evaluate(`(() => { ${enter} })()`);
  await waitFor(`document.querySelector('${stageSelector} .cover-tilt').style.getPropertyValue('--ry') !== ''`, "cover tilt starts", 2000);
  assert.equal(await page.evaluate(`document.querySelector('${stageSelector}').classList.contains('is-tilting')`), true);
  assert.notEqual(await page.evaluate(`getComputedStyle(document.querySelector('${coverSelector}')).transform`), resting);
  assert.notEqual(await page.evaluate(`document.querySelector('${stageSelector} .cover-tilt').style.getPropertyValue('--ry')`), "");
  assert.match(await page.evaluate(`document.querySelector('${stageSelector} .cover-sheen').style.transform`), /translate/);

  await page.evaluate(`(() => {
    const stage = document.querySelector('${stageSelector}');
    stage.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' }));
  })()`);
  await waitFor(`!document.querySelector('${stageSelector}').classList.contains('is-tilting')`, "tilt class removed");
  await waitFor(`getComputedStyle(document.querySelector('${coverSelector}')).transform === '${resting}'`, "cover settles back", 3000);
});

test("search, no-match state and keyboard shortcuts", async () => {
  await open();
  await page.evaluate(`(() => {
    const input = document.querySelector('#search');
    input.value = 'gamma'; input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await page.evaluate("document.querySelectorAll('.book:not([hidden])').length"), 1);
  assert.equal(await page.evaluate("document.querySelector('#clearSearch').hidden"), false);

  await page.evaluate("document.querySelector('#clearSearch').click()");
  assert.equal(await page.evaluate("document.querySelectorAll('.book:not([hidden])').length"), 5);

  await page.evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))");
  assert.equal(await page.evaluate("document.activeElement.id"), "search");

  await page.evaluate(`(() => {
    const input = document.querySelector('#search');
    input.value = 'zzzz'; input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await page.evaluate("document.querySelector('#noMatch').hidden"), false);
  assert.match(await page.evaluate("document.querySelector('#noMatch').textContent"), /zzzz/);

  await page.evaluate("document.querySelector('#search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  assert.equal(await page.evaluate("document.querySelectorAll('.book:not([hidden])').length"), 5);
});

test("tabs and hash history state", async () => {
  await open();
  await page.evaluate("document.querySelector('.nav [data-tab=upload]').click()");
  await waitFor("!document.querySelector('#panel-upload').hidden", "upload tab");
  assert.equal(await page.evaluate("location.hash"), "#upload");
  assert.equal(await page.evaluate("document.querySelector('.nav [data-tab=upload]').getAttribute('aria-current')"), "page");

  await page.evaluate("location.hash = '#settings'");
  await waitFor("!document.querySelector('#panel-settings').hidden", "settings hash");
  await waitFor("document.querySelectorAll('.set-group').length > 0", "settings rows");

  await page.evaluate("location.hash = '#library'");
  await waitFor("!document.querySelector('#panel-library').hidden", "library hash");
});

test("settings order, filtering, range and select saves", async () => {
  await open({ tab: "settings" });
  await waitFor("document.querySelectorAll('#settingGroups .set-group').length === 5", "five groups");
  const headings = await page.evaluate("[...document.querySelectorAll('#settingGroups .set-group h2')].map(node => node.textContent)");
  assert.deepEqual(headings, ["Text layout", "PDF / page", "Screen", "Device", "General"]);
  assert.equal(await page.evaluate("document.querySelector('#settingCount').textContent"), "6 of 6");
  assert.equal(await page.evaluate("document.querySelector('label[for=\"setting-copt_line_spacing\"]') !== null"), true);
  assert.equal(await page.evaluate("document.querySelector('#setting-copt_line_spacing') !== null"), true);

  await page.evaluate(`(() => {
    const input = document.querySelector('#settingSearch');
    input.value = 'margin'; input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await page.evaluate("document.querySelectorAll('#settingGroups .set-row:not([hidden])').length"), 1);
  assert.equal(await page.evaluate("document.querySelector('#actionsPanel').hidden"), true);
  assert.equal(await page.evaluate("document.querySelector('#settingCount').textContent"), "1 of 6");
  await page.evaluate("document.querySelector('#clearSettingSearch').click()");

  await page.evaluate(`(() => {
    const input = document.querySelector('[data-setting-key="copt_line_spacing"] input[type=range]');
    input.value = '120';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('[data-setting-key=\"copt_line_spacing\"] .saved.is-on') !== null", "range saved indicator");
  await waitForFixture(() => fixture.settings.find(item => item.key === "copt_line_spacing").value === 120, "range saved on server");
  assert.equal(await page.evaluate("document.querySelector('[data-setting-key=\"copt_line_spacing\"] output').textContent"), "120%");

  await page.evaluate(`(() => {
    const select = document.querySelector('[data-setting-key="copt_font_size"] select');
    select.value = [...select.options].find(option => option.textContent === '20').value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('[data-setting-key=\"copt_font_size\"] .saved.is-on') !== null", "select saved indicator");
  await waitForFixture(() => fixture.settings.find(item => item.key === "copt_font_size").value === 20, "select saved on server");
  assert.deepEqual(fixture.settingPosts.map(post => post.key), ["copt_line_spacing", "copt_font_size"]);
});

test("settings failure reverts the control", async () => {
  await open({ tab: "settings" });
  failNextSetting = true;
  const before = await page.evaluate("document.querySelector('[data-setting-key=\"copt_line_spacing\"] input[type=range]').value");
  await page.evaluate(`(() => {
    const input = document.querySelector('[data-setting-key="copt_line_spacing"] input[type=range]');
    input.value = '130';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('.toast') && document.querySelector('.toast').textContent.includes('save')", "save error toast");
  assert.equal(await page.evaluate("document.querySelector('[data-setting-key=\"copt_line_spacing\"] input[type=range]').value"), before);
  assert.equal(fixture.settings.find(item => item.key === "copt_line_spacing").value, 100);
});

test("device actions are sent through the API", async () => {
  await open({ tab: "settings" });
  await page.evaluate("window.confirm = () => true");
  await page.evaluate("document.querySelector('[data-action=wifi_off]').click()");
  await waitForFixture(() => fixture.actions.includes("wifi_off"), "wifi_off action");
  await page.evaluate("document.querySelector('[data-action=restart_koreader]').click()");
  await waitForFixture(() => fixture.actions.includes("restart_koreader"), "restart action");
  assert.deepEqual(fixture.actions, ["wifi_off", "restart_koreader"]);
});

test("upload runs through the real input and refreshes the shelf", async () => {
  await open({ tab: "upload" });
  const before = fixture.books.length;
  await page.evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['hello from the frontend test'], 'Upload Test.txt', { type: 'text/plain' }));
    const input = document.querySelector('#file');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('.u-item.is-done') !== null", "upload row done", 9000);
  assert.equal(await page.evaluate("document.querySelector('.u-state').textContent"), "Added");
  const progress = await page.evaluate(`(() => {
    const bar = document.querySelector('#queue progress');
    return { tag: bar?.tagName, value: bar?.value, max: bar?.max, label: bar?.getAttribute('aria-label') };
  })()`);
  assert.equal(progress.tag, "PROGRESS");
  assert.equal(progress.value, 100);
  assert.equal(progress.max, 100);
  assert.match(progress.label, /Upload Test[.]txt/);
  await waitForFixture(() => fixture.uploads.length === 1, "upload received");
  assert.equal(fixture.books.length, before + 1);

  await page.evaluate("document.querySelector('.nav [data-tab=library]').click()");
  await waitFor(`document.querySelectorAll('#books .book').length === ${before + 1}`, "library after upload");
  assert.equal(await page.evaluate("[...document.querySelectorAll('.book')].some(card => card.dataset.path === 'Upload Test.txt')"), true);
});

test("unsupported uploads never reach the server", async () => {
  await open({ tab: "upload" });
  await page.evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['not a book'], 'Bad Archive.zip', { type: 'application/zip' }));
    const input = document.querySelector('#file');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('.u-item.is-error') !== null", "rejected upload row");
  assert.match(await page.evaluate("document.querySelector('.u-meta').textContent"), /Unsupported/);
  assert.equal(fixture.uploads.length, 0);
});

test("nested book paths render and delete by relative path", async () => {
  const nested = {
    path: "Sanderson, Brandon/Secret Projects 4 - Sunlit Man, The.kfx",
    name: "Secret Projects 4 - Sunlit Man, The.kfx",
    title: "Secret Projects 4 - Sunlit Man, The",
    author: "", series: "", format: "kfx", size: 1024
  };
  await open({ books: [nested] });
  assert.equal(await page.evaluate("document.querySelector('.book').dataset.path"), nested.path);
  assert.equal(await page.evaluate("document.querySelector('.cv-fmt').textContent"), "kfx");
  assert.equal(await page.evaluate("document.querySelector('.book p').textContent"), "KFX");
  await page.evaluate("document.querySelector('[data-del]').click()");
  await waitForFixture(() => fixture.deletes.includes(nested.path), "nested delete committed", 10000);
});

test("delete holds undo, restores, then commits", async () => {
  await open();
  const path = "delta.cbz";
  const remove = `[...document.querySelectorAll('.book')].find(card => card.dataset.path === '${path}').querySelector('[data-del]').click()`;

  await page.evaluate(remove);
  await waitFor(`![...document.querySelectorAll('.book')].some(card => card.dataset.path === '${path}')`, "card removed");
  await waitFor("document.querySelector('.toast button') !== null", "undo action");
  assert.equal(await page.evaluate("document.activeElement === document.querySelector('.toast button')"), true);
  assert.equal(fixture.deletes.length, 0);

  await page.evaluate("document.querySelector('.toast button').click()");
  await waitFor(`[...document.querySelectorAll('.book')].some(card => card.dataset.path === '${path}')`, "card restored");
  assert.equal(fixture.deletes.length, 0);

  await page.evaluate(remove);
  await waitForFixture(() => fixture.deletes.includes(path), "delete committed", 10000);
  assert.equal(fixture.books.some(book => book.path === path), false);
});

test("delete slides the remaining grid", async () => {
  await open();
  await page.setMedia("light", "no-preference");
  await waitFor("matchMedia('(prefers-reduced-motion: reduce)').matches === false", "motion enabled");
  const before = await page.evaluate(`document.querySelector('[data-path="beta.pdf"]').getBoundingClientRect().left`);
  await page.evaluate(`(() => {
    const card = document.querySelector('[data-path="alpha.epub"]');
    card.querySelector('[data-del]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  })()`);
  await waitFor(`document.querySelector('[data-path="alpha.epub"]') === null`, "card removed", 1500);
  const moving = await page.evaluate(`getComputedStyle(document.querySelector('[data-path="beta.pdf"]')).transform`);
  assert.notEqual(moving, "none", "grid shifts with a transform");
  await waitFor(`getComputedStyle(document.querySelector('[data-path="beta.pdf"]')).transform === 'none'`, "slide settles", 1500);
  const after = await page.evaluate(`document.querySelector('[data-path="beta.pdf"]').getBoundingClientRect().left`);
  assert.ok(after < before, `beta moved from ${before} to ${after}`);
  await page.evaluate("document.querySelector('.toast button').click()");
});

test("theme follows the system preference", async () => {
  await open();
  assert.equal(await page.evaluate("document.querySelector('[data-theme-toggle]') === null"), true);
  const light = await page.evaluate("getComputedStyle(document.body).backgroundColor");

  await page.setMedia("dark", "reduce");
  await waitFor("matchMedia('(prefers-color-scheme: dark)').matches", "dark preference");
  await waitFor(`getComputedStyle(document.body).backgroundColor !== '${light}'`, "dark colors applied");
  const dark = await page.evaluate("getComputedStyle(document.body).backgroundColor");
  assert.notEqual(dark, light);
  const sum = color => color.match(/[0-9]+/g).slice(0, 3).reduce((total, value) => total + Number(value), 0);
  assert.ok(sum(dark) < sum(light), "dark theme is darker than light");

  await page.setMedia("light", "reduce");
  await waitFor(`getComputedStyle(document.body).backgroundColor === '${light}'`, "light theme reapplied");
  assert.equal(await page.evaluate("getComputedStyle(document.body).backgroundColor"), light);
});

test("mobile layout has no horizontal overflow", async () => {
  await open();
  await page.setViewport(390, 844, true);
  await waitFor("window.innerWidth === 390", "mobile viewport");
  await waitFor("matchMedia('(max-width: 760px)').matches", "mobile layout");
  await waitFor("getComputedStyle(document.querySelector('.del')).opacity === '1'", "touch delete");
  const overflow = await page.evaluate("document.documentElement.scrollWidth > window.innerWidth");
  assert.equal(overflow, false, `document scrollWidth ${overflow ? "exceeds" : "fits"} 390px`);

  const columns = await page.evaluate("getComputedStyle(document.querySelector('.grid')).gridTemplateColumns");
  assert.equal(columns.split(' ').length, 2, `expected a two-column shelf, got ${columns}`);

  const deleteOpacity = await page.evaluate("getComputedStyle(document.querySelector('.del')).opacity");
  assert.equal(deleteOpacity, "1", "delete control is reachable on touch");

  const searchHeight = await page.evaluate("document.querySelector('.searchbar .search').getBoundingClientRect().height");
  assert.ok(searchHeight >= 42, `search target is ${searchHeight}px tall`);
});

test("text scaling reflows without horizontal scrolling", async () => {
  await open();
  assert.equal(await page.evaluate("document.querySelector('meta[name=\"text-scale\"]')?.content"), "scale");
  await page.setViewport(320, 844, true);
  await page.evaluate("document.documentElement.style.fontSize = '200%'");
  await waitFor("window.innerWidth === 320", "narrow viewport");
  await waitFor("parseFloat(getComputedStyle(document.querySelector('.book h3')).fontSize) >= 24", "text scaled");
  const columns = await page.evaluate("getComputedStyle(document.querySelector('.grid')).gridTemplateColumns");
  assert.equal(columns.split(' ').length, 1, `expected one column at 200% text, got ${columns}`);
  const overflow = await page.evaluate("document.documentElement.scrollWidth > window.innerWidth");
  assert.equal(overflow, false);
});

test("empty library points at the upload tab", async () => {
  await open({ books: [] });
  await waitFor("!document.querySelector('#empty').hidden", "empty state");
  assert.equal(await page.evaluate("document.querySelector('#count').textContent"), "0");
  await page.evaluate("document.querySelector('#empty [data-tab=upload]').click()");
  await waitFor("!document.querySelector('#panel-upload').hidden", "empty-state upload link");
});

test("?q= deep link opens filtered settings", async () => {
  await open({ query: "margin" });
  assert.equal(await page.evaluate("document.querySelector('#settingSearch').value"), "margin");
  assert.equal(await page.evaluate("document.querySelectorAll('#settingGroups .set-row:not([hidden])').length"), 1);
  assert.equal(await page.evaluate("document.querySelector('#settingCount').textContent"), "1 of 6");
});

let baseUrl = "";
let runId = 0;
let page;
let chrome;
let userDataDir;
let chromeStderr = "";

async function main() {
  const chromeBinary = findChrome();
  if (!chromeBinary) {
    console.error("No Chromium found. Run inside `nix develop`, or set CHROME=/path/to/chrome.");
    process.exit(1);
  }
  if (typeof WebSocket === "undefined") {
    console.error("Node's global WebSocket is required (Node 22+).");
    process.exit(1);
  }

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kweb-ui-e2e-"));
  chrome = spawn(chromeBinary, [
    "--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu",
    "--disable-dev-shm-usage", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding", "--mute-audio",
    "--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2",
    "--remote-debugging-port=0", `--user-data-dir=${userDataDir}`, "about:blank"
  ], { stdio: ["ignore", "ignore", "pipe"] });
  chrome.stderr.on("data", chunk => { chromeStderr = (chromeStderr + chunk.toString()).slice(-4000); });

  const devtools = await waitForDevtools(userDataDir);
  const target = await (await fetch(`http://127.0.0.1:${devtools.port}/json/new?about:blank`, { method: "PUT" })).json();
  page = new Page(target.webSocketDebuggerUrl);
  await page.connect();
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Page.bringToFront");

  console.log(`kweb ui e2e — ${tests.length} tests, fixtures only, ${chromeBinary}\n`);

  let passed = 0;
  let failed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
      console.log(`  ok   ${name}`);
    } catch (error) {
      failed++;
      console.error(`  FAIL ${name}`);
      console.error(`       ${String(error.message).replace(/\n/g, "\n       ")}`);
    }
  }

  if (page.errors.length) {
    failed++;
    console.error("\n  FAIL uncaught page errors");
    for (const error of page.errors) console.error(`       ${error.split("\n")[0]}`);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

try {
  await main();
} catch (error) {
  console.error("\nui e2e could not start:", error.message);
  if (chromeStderr) console.error(chromeStderr);
  process.exitCode = 1;
} finally {
  page?.close();
  if (chrome && !chrome.killed) chrome.kill("SIGTERM");
  await new Promise(resolve => server.close(resolve));
  if (userDataDir) {
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}
