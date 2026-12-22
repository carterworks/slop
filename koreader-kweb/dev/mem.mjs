// Measures kweb's resident memory: idle, the 20s status poll, book scans,
// page loads, covers and uploads. Local runs also sample /proc for peaks;
// against a Kindle every number comes from the plugin's own /api/status.
//
//   node dev/mem.mjs --prepare [--books N] [--library DIR]
//   BASE=http://127.0.0.1:8080 PID=123 node dev/mem.mjs
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const BOOKS = Number(opt("books", 300));
const UPLOAD_MB = Number(process.env.UPLOAD_MB || 4);
const uploadName = `upload ${UPLOAD_MB} MB`;

const BASE = process.env.BASE || "http://127.0.0.1:8080";
const PID = process.env.PID;

function fail(message) {
  console.error(`mem: ${message}`);
  process.exit(1);
}

function proc(pid) {
  try {
    const text = readFileSync(`/proc/${pid}/status`, "utf8");
    return {
      rss: Number(text.match(/VmRSS:\s+(\d+)/)[1]),
      hwm: Number(text.match(/VmHWM:\s+(\d+)/)[1]),
    };
  } catch {
    return null;
  }
}

function sampler(pid) {
  if (!pid) return { peak: () => null, stop: () => {} };
  let peak = proc(pid)?.rss ?? 0;
  const timer = setInterval(() => {
    const now = proc(pid);
    if (now && now.rss > peak) peak = now.rss;
  }, 20);
  return {
    peak: () => peak,
    stop: () => clearInterval(timer),
  };
}

async function get(path, init) {
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  return { res, text };
}

function luaKb(text) {
  try {
    return JSON.parse(text)?.memory?.lua_kb;
  } catch {
    return undefined;
  }
}

const rows = [];
let baselineRss;

async function status() {
  const { text } = await get("/api/status");
  const memory = JSON.parse(text).memory || {};
  return { text, rss: memory.rss_kb, lua: memory.lua_kb };
}

async function phase(name, count, run) {
  const sample = sampler(PID);
  const start = proc(PID);
  const began = performance.now();
  const info = (await run()) || {};
  const elapsed = performance.now() - began;
  const peak = sample.peak();
  sample.stop();
  const end = proc(PID);
  const final = await status();
  if (baselineRss == null) baselineRss = start?.rss ?? final.rss;
  rows.push({
    name,
    count,
    rss: final.rss ?? end?.rss,
    lua: info.lua ?? final.lua,
    peak: PID ? Math.max(peak, end?.hwm ?? 0) : final.rss ?? end?.rss,
    dRss: final.rss != null && baselineRss != null ? final.rss - baselineRss : null,
    ms: elapsed,
  });
}

async function main() {
  const idle = await status();
  baselineRss = idle.rss;
  rows.push({ name: "idle", count: 1, rss: idle.rss, lua: idle.lua, peak: idle.rss, dRss: 0 });

  await phase("books cold", 1, async () => {
    const { text } = await get("/api/books");
    return { lua: luaKb(text) };
  });

  await phase("status x60", 60, async () => {
    let last;
    for (let i = 0; i < 60; i++) last = await status();
    return { lua: last.lua };
  });

  await phase("books x20", 20, async () => {
    let last;
    for (let i = 0; i < 20; i++) last = await get("/api/books");
    return { lua: luaKb(last.text) };
  });

  await phase("page x20", 20, async () => {
    for (let i = 0; i < 20; i++) await get("/");
    return {};
  });

  const books = JSON.parse((await get("/api/books")).text);
  const covers = books.filter((book) => book.cover).slice(0, 20);
  await phase("covers x20", covers.length, async () => {
    for (const book of covers) await get(`/api/cover?c=${encodeURIComponent(book.cover)}`);
    return {};
  });

  const payload = Buffer.alloc(UPLOAD_MB * 1024 * 1024, 0x61);
  const second = Buffer.alloc(2048, 0x62);
  await phase(uploadName, 1, async () => {
    const form = new FormData();
    form.append("files", new Blob([payload]), "mem-bench.txt");
    form.append("files", new Blob([second]), "mem-bench-2.txt");
    const res = await fetch(`${BASE}/api/upload`, { method: "POST", body: form });
    const text = await res.text();
    if (!res.ok) fail(`upload failed: ${text}`);
    const saved = JSON.parse(text).saved || [];
    for (const name of ["mem-bench.txt", "mem-bench-2.txt"]) {
      if (!saved.includes(name)) fail(`upload not saved: ${name} (${text})`);
    }

    const listed = JSON.parse((await get("/api/books")).text);
    for (const [name, size] of [["mem-bench.txt", payload.length], ["mem-bench-2.txt", second.length]]) {
      const book = listed.find((item) => item.name === name);
      if (!book || book.size !== size) fail(`uploaded size mismatch: ${JSON.stringify(book)}`);
    }
    for (const name of ["mem-bench.txt", "mem-bench-2.txt"]) {
      const deleted = await get("/api/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: name }),
      });
      if (!deleted.res.ok) fail(`cleanup delete failed: ${deleted.text}`);
    }
    return {};
  });

  const last = await status();
  rows.push({
    name: "idle final", count: 1, rss: last.rss, lua: last.lua, peak: last.rss,
    dRss: last.rss != null && baselineRss != null ? last.rss - baselineRss : null,
  });

  print();
}

function print() {
  const cols = ["phase", "n", "rss_kb", "lua_kb", "peak_kb", "d_rss", "ms"];
  const table = rows.map((row) => ({
    phase: row.name,
    n: row.count,
    rss_kb: row.rss ?? "-",
    lua_kb: row.lua ?? "-",
    peak_kb: row.peak ?? "-",
    d_rss: row.dRss == null ? "-" : (row.dRss >= 0 ? "+" : "") + row.dRss,
    ms: row.ms == null ? "-" : Math.round(row.ms),
  }));
  const width = (key) => Math.max(key.length, ...table.map((row) => String(row[key]).length));
  const widths = Object.fromEntries(cols.map((key) => [key, width(key)]));
  const line = (row) => cols.map((key) => String(row[key]).padStart(widths[key])).join("  ");
  console.log(line(Object.fromEntries(cols.map((key) => [key, key]))));
  for (const row of table) console.log(line(row));

  const poll = rows.find((row) => row.name === "status x60");
  if (poll.dRss != null) {
    console.log(`\nstatus poll: ${(poll.dRss / 60).toFixed(2)} kB/request, ` +
      `${(poll.ms / 60).toFixed(1)} ms/request ` +
      `(${poll.dRss} kB over 60 polls = 20 min at the UI's 20s interval)`);
  }
  const books = rows.find((row) => row.name === "books x20");
  if (books.dRss != null) {
    console.log(`book list:  ${(books.dRss / 20).toFixed(2)} kB/load, ` +
      `${(books.ms / 20).toFixed(1)} ms/load`);
  }
  const upload = rows.find((row) => row.name === uploadName);
  if (upload.peak && upload.rss) {
    console.log(`${uploadName}: peak ${upload.peak} kB, ${upload.peak - upload.rss} kB over end RSS`);
  }
  console.log("\n" + JSON.stringify({ base: BASE, pid: PID || null, rows: table }));
}

// A typical EPUB cover: big enough that extracting a library's worth one book
// at a time is a real allocator workout, small enough to generate 300 of them.
function makeCover() {
  const size = 64 * 1024;
  const cover = Buffer.alloc(size);
  for (let i = 0; i < size; i++) cover[i] = (i * 31) & 0xff;
  cover[0] = 0xff;
  cover[1] = 0xd8;
  cover[size - 2] = 0xff;
  cover[size - 1] = 0xd9;
  return cover;
}

// A stored (uncompressed) EPUB small enough to copy hundreds of times, with a
// cover so the scan path writes into the cover cache like a real library.
function makeEpub() {
  const files = [
    ["mimetype", Buffer.from("application/epub+zip")],
    ["META-INF/container.xml", Buffer.from(
      '<?xml version="1.0"?><container version="1.0" ' +
      'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>' +
      '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
      "</rootfiles></container>")],
    ["OEBPS/content.opf", Buffer.from(
      '<?xml version="1.0" encoding="utf-8"?>' +
      '<package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/">' +
      "<dc:title>Bench Book</dc:title><dc:creator>Mem Bench</dc:creator>" +
      '<meta name="cover" content="cover-image"/></metadata><manifest>' +
      '<item id="cover-image" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>' +
      "</manifest><spine/></package>")],
    ["OEBPS/cover.jpg", makeCover()],
  ];
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, data);
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function prepare() {
  const dir = opt("library", "/tmp/kweb-mem/library");
  mkdirSync(dir, { recursive: true });
  const epub = makeEpub();
  const signature = `${BOOKS}:${epub.length}`;
  const marker = join(dir, ".fixture");
  let current = "";
  try {
    current = readFileSync(marker, "utf8");
  } catch {}
  const existing = readdirSync(dir).filter((name) => name.endsWith(".epub"));
  if (current === signature && existing.length >= BOOKS) {
    console.log(`library already has ${existing.length} epubs: ${dir}`);
    return;
  }
  for (const name of existing) unlinkSync(join(dir, name));
  for (let i = 0; i < BOOKS; i++) {
    writeFileSync(join(dir, `Bench Book ${String(i).padStart(3, "0")}.epub`), epub);
  }
  writeFileSync(marker, signature);
  console.log(`generated ${BOOKS} epubs in ${dir}`);
}

if (args.includes("--prepare")) prepare();
else main().catch((error) => fail(error.stack || error.message));

