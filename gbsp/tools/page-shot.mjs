// usage: node tools/page-shot.mjs URL OUT.png [WIDTHxHEIGHT] [SECONDS] [JAVASCRIPT]
// Captures a client as a phone would show it, SECONDS after it loads and after running JAVASCRIPT
// in the page, such as a click on a tab. FULL=1 captures the whole page. Needs chromium on PATH.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url, out, size = "412x915", seconds = "4", js = ""] = process.argv.slice(2);
const [w, h] = size.split("x").map(Number);
const work = mkdtempSync(join(tmpdir(), "shot-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = spawn("chromium", ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${work}`, `--window-size=${w},${h}`, "about:blank"], { stdio: "ignore" });
try {
  let port;
  for (let i = 0; i < 100 && !port; i++) { try { port = readFileSync(join(work, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await sleep(100); } }
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${url}`, { method: "PUT" })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((open) => { socket.onopen = open; });
  let id = 0; const pending = new Map();
  socket.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m.result); };
  const send = (method, params) => new Promise((done) => { pending.set(++id, done); socket.send(JSON.stringify({ id, method, params })); });
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  await sleep(1500);
  if (js) { const r = await send("Runtime.evaluate", { expression: js, awaitPromise: true }); if (r?.exceptionDetails) console.error(JSON.stringify(r.exceptionDetails).slice(0, 400)); }
  await sleep(Number(seconds) * 1000);
  const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: process.env.FULL === "1" });
  writeFileSync(out, Buffer.from(data, "base64"));
  console.log(out);
} finally { browser.kill(); await sleep(200); rmSync(work, { recursive: true, force: true }); }
