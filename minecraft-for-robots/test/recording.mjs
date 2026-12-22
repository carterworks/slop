// Tests for the map renderer and run statistics. Builds a small synthetic
// world in anvil format, renders a frame, and decodes the PNG back.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, symlinkSync, utimesSync } from "node:fs"
import { join } from "node:path"
import { deflateSync, gzipSync, inflateSync } from "node:zlib"
import {
  ballVoxels,
  chooseAngle,
  composeVideo,
  createImage,
  encodePng,
  interpolatePlayers,
  isHidden,
  makeVideo,
  paintOverlay,
  parseNbt,
  projectBall,
  renderBall,
  renderCard,
  renderFrame,
  tweenFrames,
} from "../tools/map.mjs"
import { eventsBefore, parseTimeline, readTimeline } from "../tools/timeline.mjs"
import { RunMap, resolveSnapshot } from "../src/run-map.ts"
import { botUsage, formatDuration, outcome } from "../src/stats.ts"

const root = "/tmp/opencode/map-test"
rmSync(root, { recursive: true, force: true })

// --- NBT writer ------------------------------------------------------------

const i16 = (value) => {
  const buffer = Buffer.alloc(2)
  buffer.writeInt16BE(value)
  return buffer
}
const i32 = (value) => {
  const buffer = Buffer.alloc(4)
  buffer.writeInt32BE(value)
  return buffer
}
const f32 = (value) => {
  const buffer = Buffer.alloc(4)
  buffer.writeFloatBE(value)
  return buffer
}
const f64 = (value) => {
  const buffer = Buffer.alloc(8)
  buffer.writeDoubleBE(value)
  return buffer
}
const i64 = (value) => {
  const buffer = Buffer.alloc(8)
  buffer.writeBigInt64BE(BigInt(value))
  return buffer
}
const str = (value) => {
  const bytes = Buffer.from(value, "utf8")
  return Buffer.concat([i16(bytes.length), bytes])
}
const named = (type, name) => Buffer.concat([Buffer.from([type]), str(name)])
const byteTag = (name, value) => Buffer.concat([named(1, name), Buffer.from([value & 0xff])])
const intTag = (name, value) => Buffer.concat([named(3, name), i32(value)])
const longTag = (name, value) => Buffer.concat([named(4, name), i64(value)])
const floatTag = (name, value) => Buffer.concat([named(5, name), f32(value)])
const doubleTag = (name, value) => Buffer.concat([named(6, name), f64(value)])
const stringTag = (name, value) => Buffer.concat([named(8, name), str(value)])
const intArrayTag = (name, values) => Buffer.concat([named(11, name), i32(values.length), ...values.map(i32)])
const listTag = (name, type, items) =>
  Buffer.concat([named(9, name), Buffer.from([type]), i32(items.length), ...items])
const compoundBody = (entries) => Buffer.concat([...entries, Buffer.from([0])])
const compoundTag = (name, entries) => Buffer.concat([named(10, name), compoundBody(entries)])
const rootCompound = (entries) => Buffer.concat([Buffer.from([10]), str(""), compoundBody(entries)])

function writeLongArray(values) {
  return Buffer.concat([named(12, "data"), i32(values.length), ...values.map(i64)])
}

function paletteSection(y, palette, indices) {
  const entries = palette.map((name) => compoundBody([stringTag("Name", `minecraft:${name}`)]))
  const parts = [byteTag("Y", y), compoundTag("block_states", [listTag("palette", 10, entries)])]
  if (indices) {
    const bits = 4
    const perLong = Math.floor(64 / bits)
    const longs = []
    for (let i = 0; i < indices.length / perLong; i++) {
      let value = 0n
      for (let j = 0; j < perLong; j++) value |= BigInt(indices[i * perLong + j]) << BigInt(j * bits)
      longs.push(value)
    }
    parts[1] = compoundTag("block_states", [listTag("palette", 10, entries), writeLongArray(longs)])
  }
  return compoundBody(parts)
}

// --- Synthetic world -------------------------------------------------------

const dataDir = join(root, "snapshot")
const world = join(dataDir, "world")
mkdirSync(join(world, "region"), { recursive: true })
mkdirSync(join(world, "playerdata"), { recursive: true })

const indices = new Uint16Array(4096)
for (let z = 0; z < 16; z++) {
  for (let x = 0; x < 16; x++) {
    indices[(0 * 16 + z) * 16 + x] = 1 // stone surface
    if (x === 2 && z === 14) indices[(0 * 16 + z) * 16 + x] = 2 // grass
    if (x === 13 && z === 1) indices[(0 * 16 + z) * 16 + x] = 3 // water
    if (x === 5 && z === 1) indices[(0 * 16 + z) * 16 + x] = 4 // red concrete
  }
}
function regionFile(chunks) {
  const header = Buffer.alloc(8192)
  const bodies = []
  let sector = 2
  for (const { cx, cz, sections, chunk } of chunks) {
    const nbt = deflateSync(chunk ?? rootCompound([intTag("DataVersion", 3953), listTag("sections", 10, sections)]))
    const body = Buffer.alloc(Math.ceil((nbt.length + 5) / 4096) * 4096)
    body.writeUInt32BE(1 + nbt.length, 0)
    body[4] = 2 // zlib
    nbt.copy(body, 5)
    const slot = ((cx & 31) | ((cz & 31) << 5)) * 4
    header.writeUIntBE(sector, slot, 3)
    header[slot + 3] = body.length / 4096
    sector += body.length / 4096
    bodies.push(body)
  }
  return Buffer.concat([header, ...bodies])
}
function writeRegion(palette, blocks) {
  const buffer = regionFile([{ cx: 0, cz: 0, sections: [paletteSection(4, palette, blocks)] }])
  writeFileSync(join(world, "region", "r.0.0.mca"), buffer)
  return buffer
}
const region = writeRegion(["air", "stone", "grass_block", "water", "red_concrete"], indices)

writeFileSync(
  join(world, "level.dat"),
  gzipSync(
    rootCompound([
      compoundTag("Data", [intTag("SpawnX", 8), intTag("SpawnZ", 8), longTag("DayTime", 6000), byteTag("raining", 0)]),
    ]),
  ),
)

const uuid = "0123456789abcdef0123456789abcdef"
writeFileSync(
  join(world, "playerdata", `${uuid}.dat`),
  gzipSync(
    rootCompound([
      stringTag("Dimension", "minecraft:overworld"),
      listTag("Pos", 6, [f64(8.5), f64(65), f64(8.5)]),
      floatTag("Health", 20),
      intTag("XpLevel", 3),
    ]),
  ),
)
writeFileSync(join(dataDir, "usercache.json"), JSON.stringify([{ name: "bot_alice", uuid }]))

// --- Frame -----------------------------------------------------------------

const frames = join(root, "frames")
const first = renderFrame({
  world,
  usercache: join(dataDir, "usercache.json"),
  framesDir: frames,
  out: join(frames, "2026-10-30T20-39-05Z.png"),
  name: "2026-10-30T20-39-05Z",
  width: 320,
  blocks: 64,
  maxBlocks: 256,
  terrainLayer: true,
})
assert.equal(first.players.length, 1)
assert.equal(first.players[0].name, "bot_alice")
assert.equal(first.players[0].online, true)
assert.equal(first.players[0].y, 65)
assert.equal(first.day, 0)
assert.equal(first.clock, "12:00")
assert.equal(first.weather, "clear")
assert.equal(first.bounds.blocks, 64)

// Second frame, player moved, exercises the bounds sidecar.
writeFileSync(
  join(world, "playerdata", `${uuid}.dat`),
  gzipSync(
    rootCompound([
      stringTag("Dimension", "minecraft:overworld"),
      listTag("Pos", 6, [f64(14.5), f64(65), f64(8.5)]),
      floatTag("Health", 12),
      intTag("XpLevel", 4),
    ]),
  ),
)
const second = renderFrame({
  world,
  usercache: join(dataDir, "usercache.json"),
  framesDir: frames,
  out: join(frames, "2026-10-30T20-39-35Z.png"),
  name: "2026-10-30T20-39-35Z",
  width: 320,
  blocks: 64,
  maxBlocks: 256,
  terrainLayer: true,
})
assert.equal(second.players[0].x, 14.5)
assert.equal(second.players[0].health, 12)
assert.ok(existsSync(join(frames, "2026-10-30T20-39-35Z.json")))

const png = readFileSync(join(frames, "2026-10-30T20-39-05Z.png"))
assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function decodePng(buffer) {
  let offset = 8
  let width = 0
  let height = 0
  const idat = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString("ascii", offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
    }
    if (type === "IDAT") idat.push(data)
    offset += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const pixels = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (width * 4 + 1)], 0)
    raw.copy(pixels, y * width * 4, y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1))
  }
  return { width, height, pixels }
}

// The sky behind the ball is blue too, so colour checks only look inside it.
function ballDisc(bounds, width) {
  const project = projectBall(bounds, width, bounds.angle)
  const center = project(bounds.centerX, bounds.centerY, bounds.centerZ)
  const edge = project(bounds.centerX + bounds.blocks / 2, bounds.centerY, bounds.centerZ)
  const radius = Math.SQRT2 * Math.abs(edge.px - center.px)
  return (x, y) => Math.hypot(x - center.px, y - center.py) < radius
}

const image = decodePng(readFileSync(join(frames, "terrain", "2026-10-30T20-39-05Z.png")))
const inFirstBall = ballDisc(first.bounds, 320)
const pixels = () => {
  const list = []
  for (let y = 40; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (!inFirstBall(x, y)) continue
      const i = (y * image.width + x) * 4
      list.push({ x, y, r: image.pixels[i], g: image.pixels[i + 1], b: image.pixels[i + 2] })
    }
  }
  return list
}
const terrain = pixels()
assert.ok(terrain.some((p) => p.g > p.r + 30 && p.g > p.b + 30), "expected a grass-green terrain pixel")
assert.ok(terrain.some((p) => p.b > p.r + 30 && p.b > p.g + 30), "expected a water-blue terrain pixel")
assert.ok(
  terrain.some((p) => p.r > p.g + 40 && p.r > p.b + 40),
  "expected red concrete to render red, not the dyed-block grey fallback",
)

// The tweened run video paints over actor-free terrain layers recorded with
// each snapshot. Prove it prefers those layers: swap the on-disk world for
// stone after recording, and the tween must still show the recorded grass.
assert.ok(existsSync(join(frames, "terrain", "2026-10-30T20-39-05Z.png")), "expected a terrain layer per frame")
writeRegion(["air", "stone"], new Uint16Array(4096).fill(1))
const layered = tweenFrames(frames, ["2026-10-30T20-39-05Z.png", "2026-10-30T20-39-35Z.png"], {
  width: 320,
  fps: 10,
  secondsPerFrame: 0.2,
  outDir: join(root, "layer-frames"),
})
const layeredPng = decodePng(readFileSync(layered.files[1]))
let layeredGrass = false
for (let y = 40; y < layeredPng.height && !layeredGrass; y++) {
  for (let x = 0; x < layeredPng.width; x++) {
    const i = (y * layeredPng.width + x) * 4
    const [r, g, b] = [layeredPng.pixels[i], layeredPng.pixels[i + 1], layeredPng.pixels[i + 2]]
    if (g > r + 30 && g > b + 30) {
      layeredGrass = true
      break
    }
  }
}
assert.ok(
  layeredGrass,
  "expected the tween to replay the recorded grass terrain, not the stone world on disk",
)

// The ball floats on video time: it drifts against the static sky and HUD,
// visibly, yet never more than 4% of the frame.
const floating = tweenFrames(frames, ["2026-10-30T20-39-05Z.png", "2026-10-30T20-39-35Z.png"], {
  width: 320,
  fps: 10,
  secondsPerFrame: 8,
  outDir: join(root, "bob-frames"),
})
const layerPixels = decodePng(readFileSync(join(frames, "terrain", "2026-10-30T20-39-05Z.png"))).pixels
const ballCenter = projectBall(first.bounds, 320, first.bounds.angle)(
  first.bounds.centerX,
  first.bounds.centerY,
  first.bounds.centerZ,
)
const riseOf = (pixels) => {
  let best = { rise: 0, score: -1 }
  for (let rise = -16; rise <= 16; rise++) {
    let score = 0
    for (let y = Math.round(ballCenter.py); y < ballCenter.py + 90; y++) {
      for (let x = Math.round(ballCenter.px) - 40; x < ballCenter.px + 40; x += 2) {
        const [from, to] = [(y * 320 + x) * 4, ((y - rise) * 320 + x) * 4]
        if (layerPixels.compare(pixels, to, to + 3, from, from + 3) === 0) score++
      }
    }
    if (score > best.score) best = { rise, score }
  }
  return best.rise
}
const countPill = (pixels) => pixels.subarray(0, 18 * 320 * 4).filter((_, i) => i % (320 * 4) >= 250 * 4)
const bobbed = floating.files.map((file) => decodePng(readFileSync(file)).pixels)
const rises = bobbed.map(riseOf)
assert.ok(new Set(rises).size >= 3, `expected the ball to drift, got rises ${rises}`)
const peak = Math.max(...rises.map(Math.abs))
assert.ok(peak >= 0.01 * 320, `bob too subtle to notice: ${rises}`)
assert.ok(peak <= 0.04 * 320, `bob exceeds 4% of the frame: ${rises}`)
for (const pixels of bobbed) assert.deepEqual(countPill(pixels), countPill(bobbed[0]), "the HUD holds still")
const skyBand = (pixels, shift) => {
  let same = 0
  for (let y = 24; y < 90; y++) {
    for (let x = 0; x < 280; x++) {
      const [from, to] = [(y * 320 + x + shift) * 4, (y * 320 + x) * 4]
      if (pixels[0].compare(pixels[1], to, to + 3, from, from + 3) === 0) same++
    }
  }
  return same
}
// Three seconds apart: the clouds drift left, but slowly.
const cloudShifts = Array.from({ length: 41 }, (_, shift) => skyBand([bobbed[0], bobbed[30]], shift))
const drift = cloudShifts.indexOf(Math.max(...cloudShifts))
assert.ok(drift > 0, `expected clouds drifting right to left, got best shift ${drift}`)
assert.ok(drift <= 0.015 * 320 * 3, `clouds drift too fast: ${drift} px in 3 s`)
const band = 66 * 280
assert.ok(band - cloudShifts[drift] < (band - cloudShifts[0]) / 2, `sky above the ball looks static: ${cloudShifts}`)
writeFileSync(join(world, "region", "r.0.0.mca"), region)

// --- Cards and composed run video ------------------------------------------

const cards = join(root, "cards")
renderCard({
  out: join(cards, "title.png"),
  eyebrow: "GOAL",
  title: "TEST MAP",
  footer: "GOAL · TEST",
  width: 320,
})
renderCard({
  out: join(cards, "stats.png"),
  eyebrow: "RUN STATS",
  title: "RESULT: SUCCESS",
  body: ["WALLCLOCK  2M 5S", "TOKENS     4,321", "BOTS       3"],
  footer: "MODEL MOCK/MOCK",
  width: 320,
})
assert.ok(existsSync(join(cards, "title.png")))
assert.ok(readFileSync(join(cards, "title.png")).length > 500)
assert.ok(existsSync(join(cards, "stats.png")))

// --- Video -----------------------------------------------------------------

const videoTranscripts = join(root, "video-transcripts")
mkdirSync(videoTranscripts, { recursive: true })
writeFileSync(
  join(videoTranscripts, "run-1.jsonl"),
  `${JSON.stringify({ ts: "2026-10-30T20:39:10Z", type: "chat", from: "bot_alice", message: "hello" })}\n`,
)

let ffmpeg = false
try {
  execFileSync(process.env.FFMPEG ?? "ffmpeg", ["-version"], { stdio: "ignore" })
  ffmpeg = true
} catch {
  console.log("ffmpeg not found; skipping video encode")
}
if (ffmpeg) {
  const result = makeVideo({
    framesDir: frames,
    out: join(root, "map.mp4"),
    secondsPerFrame: 0.5,
    ffmpeg: process.env.FFMPEG ?? "ffmpeg",
  })
  assert.equal(result.frames, 2)
  assert.ok(existsSync(join(root, "map.mp4")))
  assert.ok(readFileSync(join(root, "map.mp4")).length > 1000)

  const composed = composeVideo({
    out: join(root, "composed.mp4"),
    framesDir: frames,
    since: "2026-10-30T20:39:00Z",
    until: "2026-10-30T20:40:00Z",
    frame: join(frames, "2026-10-30T20-39-35Z.png"),
    intro: join(cards, "title.png"),
    introSeconds: 3,
    outro: join(cards, "stats.png"),
    outroSeconds: 4,
    secondsPerFrame: 0.5,
    frameSeconds: 2,
    width: 320,
    transcripts: join(root, "video-transcripts"),
    ffmpeg: process.env.FFMPEG ?? "ffmpeg",
  })
  assert.equal(composed.frames, 2)
  assert.ok(composed.tweened >= 2)
  assert.equal(composed.events, 1)
  assert.ok(Math.abs(composed.seconds - 9.5333) < 0.01)
  assert.ok(readFileSync(join(root, "composed.mp4")).length > 1000)
}

// --- Run map (success and failure paths) -----------------------------------

const server = join(root, "server")
mkdirSync(join(server, ".zfs", "snapshot"), { recursive: true })
symlinkSync(dataDir, join(server, ".zfs", "snapshot", "mc-20261030T203905Z"), "dir")
symlinkSync(dataDir, join(server, ".zfs", "snapshot", "mc-20261030T203935Z"), "dir")
assert.equal(resolveSnapshot(server), join(server, ".zfs", "snapshot", "mc-20261030T203935Z"))
assert.equal(resolveSnapshot(dataDir), dataDir)
assert.equal(resolveSnapshot(join(root, "missing")), null)

const runDir = join(root, "run")
const runMap = new RunMap({
  runDir,
  source: server,
  frames,
  goal: "TEST MAP",
  startedAt: "2026-10-30T20:39:00Z",
})
const rendered = runMap.render()
assert.ok(rendered)
assert.ok(existsSync(rendered))
assert.equal(runMap.render(), rendered)
assert.equal(
  new RunMap({ runDir: join(root, "run-missing"), source: join(root, "missing"), goal: "x", startedAt: "2026-10-30T20:39:00Z" }).render(),
  null,
)

if (ffmpeg) {
  const stats = {
    goal: "TEST MAP",
    model: "mock/mock",
    outcome: "SUCCESS",
    startedAt: "2026-10-30T20:39:00Z",
    finishedAt: "2026-10-30T20:41:05Z",
    wallclockSeconds: 125,
    agentSeconds: 120,
    timedOut: false,
    tokens: {
      total: 6200,
      input: 3000,
      output: 1200,
      reasoning: 121,
      cacheRead: 1800,
      cacheWrite: 200,
      promptTotal: 5000,
    },
    cost: 0.0123,
    computedCost: 0.0123,
    pricing: [{ input: 1, output: 2, cache: { read: 0.1, write: 0.5 } }],
    bots: { names: ["bot_a", "bot_b", "bot_c"], spawns: 4 },
    map: rendered,
    video: null,
  }
  const video = runMap.video(stats)
  assert.ok(video)
  assert.ok(existsSync(join(runDir, "map", "title.png")))
  assert.ok(existsSync(join(runDir, "map", "stats.png")))
  assert.ok(readFileSync(video).length > 1000)
  assert.equal(runMap.video(stats), video)
}

// --- Stats -----------------------------------------------------------------

const transcripts = join(root, "transcripts")
mkdirSync(transcripts, { recursive: true })
writeFileSync(
  join(transcripts, "run-1.jsonl"),
  [
    JSON.stringify({ type: "bot.spawn", bot: "miner", username: "bot_miner" }),
    JSON.stringify({ type: "bot.spawn", bot: "builder", username: "bot_builder" }),
    JSON.stringify({ type: "bot.spawn", bot: "builder", username: "bot_builder" }),
    JSON.stringify({ type: "bot.end", bot: "builder" }),
  ].join("\n"),
)
writeFileSync(join(transcripts, "run-2.jsonl"), `${JSON.stringify({ type: "bot.spawn", bot: "scout", username: "bot_scout" })}\n`)
writeFileSync(join(transcripts, "run-3.jsonl"), "not json\n")
assert.deepEqual(botUsage(transcripts), {
  names: ["bot_builder", "bot_miner", "bot_scout"],
  spawns: 4,
})
assert.deepEqual(botUsage(join(root, "missing")), { names: [], spawns: 0 })

assert.equal(outcome("RESULT: SUCCESS\nEVIDENCE: x"), "SUCCESS")
assert.equal(outcome("RESULT: PARTIAL"), "PARTIAL")
assert.equal(outcome("RESULT: FAILED"), "FAILED")
assert.equal(outcome("no result here"), "UNKNOWN")
assert.equal(formatDuration(3725), "1h 2m 5s")
assert.equal(formatDuration(125), "2m 5s")
assert.equal(formatDuration(9), "9s")

// --- NBT round trip --------------------------------------------------------

const sample = rootCompound([stringTag("name", "grass_block"), intTag("count", 7)])
assert.deepEqual(parseNbt(sample), { name: "grass_block", count: 7 })

// --- Transcript timeline and video overlay ---------------------------------

const timelineDir = join(root, "timeline")
mkdirSync(timelineDir, { recursive: true })
const T0 = "2026-10-30T20:39:00.000Z"
const row = (seconds, event) => JSON.stringify({ ts: new Date(Date.parse(T0) + seconds * 1000).toISOString(), ...event })
writeFileSync(
  join(timelineDir, "run-1.jsonl"),
  [
    row(0, { type: "bot.spawn", bot: "alice", username: "bot_alice" }),
    row(30, { type: "chat", bot: "alice", from: "bot_bob", message: "bring cobblestone" }),
    row(35, { type: "system", bot: "alice", message: "bot_alice: hello there" }),
    row(45, { type: "system", bot: "alice", message: "bot_alice has made the advancement [Stone Age]" }),
    row(60, { type: "system", bot: "alice", message: "bot_alice was slain by zombie" }),
    row(70, { type: "craft", item: "stone_pickaxe", times: 1 }),
    row(100, { type: "whisper", bot: "alice", from: "bot_bob", message: "on my way" }),
  ].join("\n"),
)
writeFileSync(join(timelineDir, "run-2.jsonl"), `${row(110, { type: "bot.death", bot: "alice" })}\nnot json\n`)

const timeline = readTimeline(timelineDir)
assert.deepEqual(
  timeline.map((event) => event.kind),
  ["join", "chat", "achievement", "death", "milestone", "whisper", "death"],
)
assert.equal(timeline[0].bot, "bot_alice")
assert.equal(timeline[1].from, "bot_bob")
assert.equal(timeline[2].title, "Stone Age")
assert.match(timeline[3].text, /slain/)
assert.equal(timeline[4].milestone, "stone_pickaxe")
assert.equal(timeline[4].title, "GETTING AN UPGRADE")
assert.equal(timeline.at(-1).text, "bot_alice died")
assert.deepEqual(readTimeline(join(root, "missing")), [])
assert.deepEqual(eventsBefore(timeline, Date.parse(T0) + 60_000).map((event) => event.kind), [
  "join",
  "chat",
  "achievement",
  "death",
])
assert.deepEqual(eventsBefore(timeline, Date.parse(T0) + 60_000, 31).map((event) => event.kind), ["chat", "achievement", "death"])

const nbtString = (value) => ({ type: "string", value })
const kicks = parseTimeline([
  JSON.parse(row(0, { type: "bot.kicked", bot: "bravo", reason: { type: "compound", value: { translate: nbtString("multiplayer.disconnect.duplicate_login") } } })),
  JSON.parse(
    row(1, {
      type: "bot.kicked",
      bot: "charlie",
      reason: {
        type: "compound",
        value: {
          translate: nbtString("multiplayer.disconnect.incompatible"),
          with: { type: "list", value: { type: "string", value: ["26.1"] } },
        },
      },
    }),
  ),
  JSON.parse(row(2, { type: "bot.kicked", bot: "delta", reason: JSON.stringify({ text: "Server ", extra: [{ text: "closed" }] }) })),
  JSON.parse(row(3, { type: "bot.kicked", bot: "echo", reason: "Flying is not enabled on this server" })),
  JSON.parse(row(4, { type: "bot.kicked", bot: "foxtrot" })),
])
assert.deepEqual(
  kicks.map((event) => event.text),
  [
    "bravo was kicked: You logged in from another location",
    "charlie was kicked: multiplayer.disconnect.incompatible (26.1)",
    "delta was kicked: Server closed",
    "echo was kicked: Flying is not enabled on this server",
    "foxtrot was kicked: unknown",
  ],
)

const droppedDeath = parseTimeline([
  { ts: T0, type: "system", message: "A Minecraft Server is starting" },
  { ts: T0, type: "chat", message: "" },
])
assert.deepEqual(droppedDeath, [])

// One death, heard by two bots and also reported by the helper, is one line.
const oneDeath = parseTimeline([
  { ts: T0, type: "bot.spawn", bot: "alice", username: "bot_alice" },
  { ts: T0, type: "system", bot: "alice", message: "bot_alice was slain by zombie" },
  { ts: T0, type: "bot.death", bot: "alice" },
  { ts: T0, type: "system", bot: "bob", message: "bot_alice was slain by zombie" },
])
assert.deepEqual(
  oneDeath
    .filter((event) => event.kind === "death")
    .map((event) => [event.kind, event.bot, event.text]),
  [["death", "bot_alice", "bot_alice was slain by zombie"]],
)

// Scripts run in parallel, so rows arrive out of order; a milestone belongs to
// the earliest row that shows it, not the first file read.
const outOfOrder = parseTimeline([
  {
    ts: "2026-10-30T20:39:30.000Z",
    type: "inv",
    items: [
      { name: "birch_log", count: 3 },
      { name: "stone_pickaxe", count: 1 },
    ],
  },
  { ts: "2026-10-30T20:39:10.000Z", type: "craft", item: "stone_pickaxe", times: 1 },
])
assert.deepEqual(
  outOfOrder.map((event) => [event.ts, event.milestone]),
  [
    ["2026-10-30T20:39:10.000Z", "stone_pickaxe"],
    ["2026-10-30T20:39:30.000Z", "logs"],
  ],
)

function overlayPng(at) {
  const canvas = createImage(960)
  paintOverlay(canvas, { width: 960, at: Date.parse(at), events: timeline, startedAt: Date.parse(T0) })
  return encodePng(960, 960, canvas.data)
}

function scanRegion(png, test) {
  const { width, height, pixels } = decodePng(png)
  let count = 0
  let red = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!test(x, y)) continue
      const i = (y * width + x) * 4
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]]
      if (r === 0x10 && g === 0x14 && b === 0x1b) continue
      count++
      if (r > g + 40 && r > b + 40) red++
    }
  }
  return { count, red }
}

const blank = encodePng(960, 960, createImage(960).data)
const feedFrame = overlayPng("2026-10-30T20:40:01.000Z")
assert.notDeepEqual(feedFrame, blank)
const chatArea = scanRegion(feedFrame, (x, y) => x < 620 && y > 800)
assert.ok(chatArea.count > 0, "expected a chat panel")
assert.ok(chatArea.red > 0, "expected the death line in red")
const quiet = scanRegion(overlayPng("2026-10-30T20:45:00.000Z"), (x, y) => x < 620 && y > 800)
assert.equal(quiet.red, 0, "old deaths must fall out of the feed")
assert.equal(quiet.count, 0, "old chat must fall out of the feed")

const toastOn = scanRegion(overlayPng("2026-10-30T20:39:47.000Z"), (x, y) => x > 620 && y > 40 && y < 140)
const toastOff = scanRegion(overlayPng("2026-10-30T20:39:52.000Z"), (x, y) => x > 620 && y > 40 && y < 140)
assert.ok(toastOn.count > 200, "expected an advancement toast right after the achievement")
assert.equal(toastOff.count, 0, "the toast must clear after five seconds")

// Toasts stack, newest on top, and each leaves on its own timeout.
const stackEvents = parseTimeline([
  { ts: T0, type: "achievement", title: "Stone Age" },
  { ts: "2026-10-30T20:39:02.000Z", type: "achievement", title: "Acquire Hardware" },
])
function toastExtent(at) {
  const canvas = createImage(960)
  paintOverlay(canvas, { width: 960, at: Date.parse(at), events: stackEvents, startedAt: Date.parse(T0) })
  const { width, height, pixels } = decodePng(encodePng(960, 960, canvas.data))
  let count = 0
  let maxY = 0
  for (let y = 40; y < 400; y++) {
    for (let x = 620; x < width; x++) {
      const i = (y * width + x) * 4
      if (pixels[i] === 0x10 && pixels[i + 1] === 0x14 && pixels[i + 2] === 0x1b) continue
      count++
      maxY = Math.max(maxY, y)
    }
  }
  return { count, maxY }
}
const oneToast = toastExtent("2026-10-30T20:39:01.000Z")
const twoToasts = toastExtent("2026-10-30T20:39:03.000Z")
assert.ok(oneToast.count > 200, "expected the first toast")
assert.ok(twoToasts.count > oneToast.count * 1.6, "expected a second toast stacked below")
assert.ok(twoToasts.maxY > oneToast.maxY + 40, "the stack must grow downward")
assert.equal(toastExtent("2026-10-30T20:39:08.000Z").count, 0, "stacked toasts must leave on timeout")

// Toasts slide in from the right, fade in, and fade out before leaving.
const animated = parseTimeline([{ ts: T0, type: "achievement", title: "Stone Age" }])
function animatedExtent(at) {
  const canvas = createImage(960)
  paintOverlay(canvas, {
    width: 960,
    at: Date.parse(at),
    events: animated,
    startedAt: Date.parse(T0),
    toastMs: 5000,
    enterMs: 2000,
    exitMs: 1000,
  })
  const { width, height, pixels } = decodePng(encodePng(960, 960, canvas.data))
  let count = 0
  let maxX = 0
  let ink = 0
  for (let y = 40; y < 300; y++) {
    for (let x = 620; x < width; x++) {
      const i = (y * width + x) * 4
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]]
      if (r === 0x10 && g === 0x14 && b === 0x1b) continue
      count++
      maxX = Math.max(maxX, x)
      // Title text in the overlay ink lands unblended only at full opacity.
      if (r === 0x2e && g === 0x26 && b === 0x48) ink++
    }
  }
  return { count, maxX, ink }
}
const settled = animatedExtent("2026-10-30T20:39:02.000Z")
const entering = animatedExtent("2026-10-30T20:39:00.200Z")
const leaving = animatedExtent("2026-10-30T20:39:04.600Z")
assert.ok(entering.maxX > settled.maxX, "the toast slides in from the right")
assert.equal(entering.ink, 0, "the first frames are translucent")
assert.ok(settled.ink > 100, "a settled toast is fully opaque")
assert.ok(leaving.count > 0, "the toast is still drawn while it leaves")
assert.equal(leaving.ink, 0, "it fades out before it disappears")
assert.equal(animatedExtent("2026-10-30T20:39:05.200Z").count, 0, "it is gone once its window ends")

// --- Tweening --------------------------------------------------------------

const firstPlayer = { uuid: "u1", name: "bot_a", x: 0, y: 64, z: 0, health: 20, dimension: "minecraft:overworld", online: true }
const a = { players: [firstPlayer] }
const b = {
  players: [
    { ...firstPlayer, x: 10, y: 70, z: 20, health: 10 },
    { uuid: "u2", name: "bot_b", x: 4, y: 64, z: 4, health: 20, dimension: "minecraft:overworld", online: true },
  ],
}
const mid = interpolatePlayers(a, b, 0.5)
assert.equal(mid.length, 1)
assert.equal(mid[0].x, 5)
assert.equal(mid[0].y, 67)
assert.equal(mid[0].z, 10)
assert.equal(mid[0].health, 10)
const end = interpolatePlayers(a, b, 1)
assert.equal(end.length, 2)
assert.equal(end[0].x, 10)
const offline = { players: [{ ...firstPlayer, online: false }] }
assert.equal(interpolatePlayers(a, offline, 0.5)[0].online, true, "a bot that logs out walks on until the next snapshot")
assert.equal(interpolatePlayers(a, offline, 1)[0].online, false, "and is gone at it")
assert.equal(interpolatePlayers(offline, a, 0.5)[0].online, false, "a bot that logs in does not slide from its logout spot")
assert.equal(interpolatePlayers(offline, a, 1)[0].online, true, "it appears at the next snapshot")

// A 32-block ball over four chunks of grass-topped stone that rises toward
// the south-east, with one block of each translucency class and a sealed
// two-block pocket underground.
const ballWorld = join(root, "ball", "world")
mkdirSync(join(ballWorld, "region"), { recursive: true })
const BALL_PALETTE = ["air", "stone", "grass_block", "water", "glass", "ice", "oak_leaves"]
const groundAt = (x, z) => 50 + Math.floor((x + z) / 4)
const specials = new Map([
  ["16,56,10", 3],
  ["16,56,11", 4],
  ["16,56,12", 5],
  ["16,56,13", 6],
  ["20,46,20", 0],
  ["20,47,20", 0],
])
function ballSection(cx, cz, sy) {
  const blocks = new Uint16Array(4096)
  for (let y = 0; y < 16; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const [wx, wy, wz] = [cx * 16 + x, sy * 16 + y, cz * 16 + z]
        const ground = groundAt(wx, wz)
        blocks[(y * 16 + z) * 16 + x] = specials.get(`${wx},${wy},${wz}`) ?? (wy < ground ? 1 : wy === ground ? 2 : 0)
      }
    }
  }
  return paletteSection(sy, BALL_PALETTE, blocks)
}
writeFileSync(
  join(ballWorld, "region", "r.0.0.mca"),
  regionFile(
    [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ].map(([cx, cz]) => ({ cx, cz, sections: [2, 3, 4].map((sy) => ballSection(cx, cz, sy)) })),
  ),
)
const ball = { centerX: 16, centerY: 56, centerZ: 16, blocks: 32 }
const voxels = ballVoxels(ballWorld, ball)
const cell = (x, y, z) => ((y - 40) * voxels.n + (z - 0)) * voxels.n + (x - 0)
assert.equal(voxels.n, 32)
assert.equal(voxels.step, 1)
assert.equal(voxels.kinds[cell(0, 40, 0)], 0, "bounding-cube corners lie outside the sphere")
assert.equal(voxels.kinds[cell(31, 71, 31)], 0, "bounding-cube corners lie outside the sphere")
assert.equal(voxels.kinds[cell(16, 48, 16)], 1, "the ball keeps solid stone near its center")
assert.equal(voxels.colors[cell(16, groundAt(16, 16), 16)], 0x5f9e3d, "the surface is grass")
assert.equal(voxels.kinds[cell(16, 56, 10)], 2, "water is translucent")
assert.equal(voxels.kinds[cell(16, 56, 11)], 2, "glass is translucent")
assert.equal(voxels.kinds[cell(16, 56, 12)], 2, "ice is translucent")
assert.equal(voxels.kinds[cell(16, 56, 13)], 1, "leaves are opaque")
assert.equal(voxels.kinds[cell(20, 47, 20)], 0, "the pocket is carved out")

const coarse = ballVoxels(ballWorld, ball, 8)
assert.equal(coarse.n, 8)
assert.equal(coarse.step, 4)

const unmapped = ballVoxels(ballWorld, { centerX: 200, centerY: 63, centerZ: 200, blocks: 16 })
const unmappedCell = (y) => ((y - 55) * 16 + 8) * 16 + 8
assert.equal(unmapped.kinds[unmappedCell(62)], 1, "missing chunks are stone below y=63")
assert.equal(unmapped.colors[unmappedCell(62)], 0x8b8b8b)
assert.equal(unmapped.kinds[unmappedCell(63)], 0, "missing chunks are air from y=63")

const floor = ballVoxels(ballWorld, { centerX: 200, centerY: -64, centerZ: 200, blocks: 16 })
const floorCell = (y) => ((y + 72) * 16 + 8) * 16 + 8
assert.equal(floor.kinds[floorCell(-64)], 1, "missing chunks are stone down to the world floor")
assert.equal(floor.kinds[floorCell(-65)], 0, "missing chunks are air below the world floor")

const legacyWorld = join(root, "legacy", "world")
mkdirSync(join(legacyWorld, "region"), { recursive: true })
writeFileSync(
  join(legacyWorld, "region", "r.0.0.mca"),
  regionFile([
    {
      cx: 12,
      cz: 12,
      chunk: rootCompound([
        intTag("DataVersion", 1343),
        compoundTag("Level", [stringTag("Status", "full"), listTag("Sections", 10, [paletteSection(3, ["air"])])]),
      ]),
    },
  ]),
)
const legacy = ballVoxels(legacyWorld, { centerX: 200, centerY: 56, centerZ: 200, blocks: 16 })
assert.equal(legacy.kinds[((56 - 48) * 16 + 8) * 16 + 8], 1, "a pre-1.18 chunk is filled like a missing one")

const offset = ballVoxels(ballWorld, { centerX: 16.5, centerY: 56.5, centerZ: 16.5, blocks: 32 })
assert.ok([offset.x0, offset.y0, offset.z0].every(Number.isInteger), "cells line up with blocks")
const offsetCell = (x, y, z) => ((y - offset.y0) * offset.n + (z - offset.z0)) * offset.n + (x - offset.x0)
assert.equal(offset.kinds[offsetCell(16, 56, 10)], 2, "each cell draws the block at its own position")

assert.equal(chooseAngle(voxels), "NW", "the camera looks from the low side of the slope")

const ANGLES = ["NE", "SE", "SW", "NW"]
const hud = 8 + 16
const emptyVoxels = { ...voxels, kinds: new Uint8Array(voxels.kinds.length) }

// Night tints the sky toward indigo rather than only darkening it.
const skyTop = (light) => {
  const row = renderBall(emptyVoxels, { ball, width: 160, angle: "NE", light }).image.data.subarray(0, 160 * 4)
  // A median skips the odd star.
  return [0, 1, 2].map((c) => row.filter((_, i) => i % 4 === c).sort((a, b) => a - b)[80])
}
const [daySky, nightSky] = [skyTop(1), skyTop(0.45)]
assert.ok(daySky[2] > daySky[0] + 40 && daySky[2] > 200, "a day frame has a light blue sky")
assert.ok(nightSky[2] > nightSky[0] + 40 && nightSky[2] < daySky[2], "a night frame has a deeper blue sky")
const centers = ANGLES.map((angle) => projectBall(ball, 160, angle)(16, 56, 16))
for (const center of centers) {
  assert.equal(center.px, centers[0].px, "the ball center projects to the same pixel from every angle")
  assert.equal(center.py, centers[0].py, "the ball center projects to the same pixel from every angle")
}
for (const angle of ANGLES) {
  const project = projectBall(ball, 160, angle)
  for (let a = 0; a < 24; a++) {
    for (let b = 0; b <= 12; b++) {
      const [theta, phi] = [(a / 24) * 2 * Math.PI, (b / 12) * Math.PI]
      const p = project(
        16 + 16 * Math.sin(phi) * Math.cos(theta),
        56 + 16 * Math.cos(phi),
        16 + 16 * Math.sin(phi) * Math.sin(theta),
      )
      assert.ok(p.px >= 0 && p.px < 160 && p.py >= hud && p.py < 160, `${angle} keeps the ball in frame below the HUD`)
    }
  }
  const { image: ballImage } = renderBall(voxels, { ball, width: 160, angle, light: 1 })
  const { image: skyImage } = renderBall(emptyVoxels, { ball, width: 160, angle, light: 1 })
  let stray = 0
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      if (y >= hud && x > 0 && x < 159 && y < 159) continue
      const i = (y * 160 + x) * 4
      if ([0, 1, 2].some((c) => ballImage.data[i + c] !== skyImage.data[i + c])) stray++
    }
  }
  assert.equal(stray, 0, `${angle} draws nothing on the frame edge or in the HUD band`)
}

const cube = { centerX: 1.5, centerY: 1.5, centerZ: 1.5, blocks: 3 }
const kinds = new Uint8Array(27)
const colors = new Uint32Array(27)
kinds[13] = 1
colors[13] = 0x5f9e3d
const cubeVoxels = { n: 3, step: 1, x0: 0, y0: 0, z0: 0, kinds, colors }
const pixelAt = ({ data }, { px, py }) => {
  const i = (Math.floor(py) * 160 + Math.floor(px)) * 4
  return [data[i], data[i + 1], data[i + 2]]
}
for (const [angle, xSide, zSide] of [
  ["NE", 2, 1],
  ["SE", 2, 2],
  ["SW", 1, 2],
  ["NW", 1, 1],
]) {
  const project = projectBall(cube, 160, angle)
  const { image: cubeImage, depth } = renderBall(cubeVoxels, { ball: cube, width: 160, angle, light: 1 })
  const top = pixelAt(cubeImage, project(1.5, 2, 1.5))
  const xFace = pixelAt(cubeImage, project(xSide, 1.5, 1.5))
  const zFace = pixelAt(cubeImage, project(1.5, 1.5, zSide))
  assert.ok(top[1] > top[0] + 40 && top[1] > top[2] + 40 && top[1] > 140, `${angle} top face is grass green`)
  for (const side of [xFace, zFace]) {
    assert.ok(side[1] > side[0] && side[1] < top[1], `${angle} side faces are darker grass`)
  }
  assert.notEqual(xFace[1], zFace[1], `${angle} side faces are shaded apart`)
  const { px, py, depth: front } = project(1.5, 2, 1.5)
  assert.ok(Math.abs(depth[Math.floor(py) * 160 + Math.floor(px)] - front) < 0.1, "depth records the top face")
  assert.equal(depth[0], Infinity)

  const [dx, dz] = [xSide === 2 ? 1 : -1, zSide === 2 ? 1 : -1]
  const pair = { ...cubeVoxels, kinds: kinds.slice(), colors: colors.slice() }
  const nearer = (3 + 1 + dz) * 3 + 1 + dx
  pair.kinds[nearer] = 1
  pair.colors[nearer] = 0xa03030
  const { image: pairImage } = renderBall(pair, { ball: cube, width: 160, angle, light: 1 })
  const covered = pixelAt(pairImage, project(1.5 + dx, 2, 1.5 + dz))
  assert.ok(covered[0] > covered[1] + 40, `${angle} draws the nearer cube over the farther one`)
}

for (const angle of ANGLES) {
  const project = projectBall(ball, 160, angle)
  const { depth } = renderBall(voxels, { ball, width: 160, angle, light: 1 })
  const standing = { x: 16.5, y: groundAt(16, 16) + 1, z: 16.5 }
  assert.equal(isHidden(depth, project, standing, 160), false, `${angle} shows a bot standing on the surface`)
  assert.equal(isHidden(depth, project, { x: 20.5, y: 46, z: 20.5 }, 160), true, `${angle} hides a bot sealed in stone`)
}

// --- Ball frames -----------------------------------------------------------

const stageWorld = join(root, "stage", "world")
mkdirSync(join(stageWorld, "region"), { recursive: true })
mkdirSync(join(stageWorld, "playerdata"), { recursive: true })
writeFileSync(join(stageWorld, "region", "r.0.0.mca"), readFileSync(join(ballWorld, "region", "r.0.0.mca")))
writeFileSync(
  join(stageWorld, "level.dat"),
  gzipSync(
    rootCompound([compoundTag("Data", [compoundTag("spawn", [intArrayTag("pos", [16, 60, 16])]), longTag("DayTime", 6000)])]),
  ),
)
const stageUuid = (n) => `${String(n).padStart(2, "0")}${"ab".repeat(15)}`
function placeBots(bots) {
  rmSync(join(stageWorld, "playerdata"), { recursive: true, force: true })
  mkdirSync(join(stageWorld, "playerdata"), { recursive: true })
  for (const [n, [x, y, z]] of Object.entries(bots)) {
    writeFileSync(
      join(stageWorld, "playerdata", `${stageUuid(n)}.dat`),
      gzipSync(
        rootCompound([
          stringTag("Dimension", "minecraft:overworld"),
          listTag("Pos", 6, [f64(x), f64(y), f64(z)]),
          floatTag("Health", 20),
        ]),
      ),
    )
  }
}
function stageFrame(dir, name, extra = {}) {
  return renderFrame({
    world: stageWorld,
    framesDir: dir,
    out: join(dir, `${name}.png`),
    name,
    width: 320,
    blocks: 64,
    maxBlocks: 256,
    terrainLayer: true,
    ...extra,
  })
}
const surface = [16.5, groundAt(16, 16) + 1, 16.5]

const anchored = join(root, "anchored")
placeBots({ 1: surface })
const anchoredFirst = stageFrame(anchored, "2026-10-30T20-39-05Z")
assert.equal(anchoredFirst.bounds.centerX, 16.5)
assert.equal(anchoredFirst.bounds.centerY, surface[1], "the anchor center includes the height")
assert.ok(ANGLES.includes(anchoredFirst.bounds.angle))
const persisted = JSON.parse(readFileSync(join(anchored, ".bounds.json"), "utf8"))
assert.equal(persisted.angle, anchoredFirst.bounds.angle, "the angle is persisted with the anchor")
assert.equal(persisted.centerY, surface[1])

placeBots({ 1: [28.5, groundAt(28, 4) + 1, 4.5] })
const anchoredSecond = stageFrame(anchored, "2026-10-30T20-39-35Z")
assert.equal(anchoredSecond.bounds.angle, anchoredFirst.bounds.angle, "the angle never changes once chosen")
assert.equal(anchoredSecond.bounds.centerX, 16.5, "the center stays on the anchor")

placeBots({ 1: [16.5, surface[1] - 30, 16.5] })
const grown = stageFrame(anchored, "2026-10-30T20-40-05Z")
assert.equal(grown.bounds.blocks, 128, "a bot moving straight down grows the ball")
assert.equal(grown.bounds.centerY, surface[1])
assert.equal(grown.bounds.angle, anchoredFirst.bounds.angle)

const upgraded = join(root, "upgraded")
mkdirSync(upgraded, { recursive: true })
writeFileSync(
  join(upgraded, ".bounds.json"),
  JSON.stringify({ centerX: 400, centerZ: 400, blocks: 64, anchor: true }),
)
placeBots({ 1: surface })
const reanchored = stageFrame(upgraded, "2026-10-30T20-39-05Z")
assert.equal(reanchored.bounds.centerX, 16.5, "a top-down state without centerY and angle is re-anchored")
assert.equal(reanchored.bounds.centerY, surface[1])
assert.ok(ANGLES.includes(JSON.parse(readFileSync(join(upgraded, ".bounds.json"), "utf8")).angle))

placeBots({})
const idle = stageFrame(join(root, "idle"), "2026-10-30T20-39-05Z", { terrainLayer: false })
assert.deepEqual([idle.bounds.centerX, idle.bounds.centerY, idle.bounds.centerZ], [16, 60, 16], "idle frames center on spawn.pos")
assert.equal(idle.bounds.anchor, false)
assert.equal(existsSync(join(root, "idle", ".bounds.json")), false, "no anchor, no state to persist")

const sealed = [20.5, 46, 20.5]
placeBots({ 1: surface, 2: sealed })
const seen = stageFrame(join(root, "seen"), "2026-10-30T20-39-05Z")
const byUuid = (meta, n) => meta.players.find((player) => player.uuid === stageUuid(n))
assert.equal(byUuid(seen, 1).hidden, false, "a bot on the surface is visible")
assert.equal(byUuid(seen, 2).hidden, true, "a bot sealed in stone is hidden")

const markerCenter = (meta, player, layerPixels, framePixels) => {
  const { px, py } = projectBall(meta.bounds, 320, meta.bounds.angle)(player.x, player.y + 1, player.z)
  const at = (Math.round(py) * 320 + Math.round(px)) * 4
  return [framePixels.subarray(at, at + 3), layerPixels.subarray(at, at + 3)]
}
const seenLayer = decodePng(readFileSync(join(root, "seen", "terrain", "2026-10-30T20-39-05Z.png"))).pixels
const seenFrame = decodePng(readFileSync(join(root, "seen", "2026-10-30T20-39-05Z.png"))).pixels
const [solidMarker, solidGround] = markerCenter(seen, byUuid(seen, 1), seenLayer, seenFrame)
const [ghostMarker, ghostGround] = markerCenter(seen, byUuid(seen, 2), seenLayer, seenFrame)
assert.notDeepEqual([...solidMarker], [...solidGround], "a visible bot is a solid disc")
assert.deepEqual([...ghostMarker], [...ghostGround], "a hidden bot is a hollow ring")

placeBots({ 1: surface, 2: [8.5, groundAt(8, 24) + 1, 24.5] })
const stale = new Date(Date.now() - 600_000)
utimesSync(join(stageWorld, "playerdata", `${stageUuid(2)}.dat`), stale, stale)
const away = stageFrame(join(root, "away"), "2026-10-30T20-39-05Z")
assert.equal(byUuid(away, 2).online, false)
assert.equal(byUuid(away, 2).hidden, false)
placeBots({ 1: surface })
stageFrame(join(root, "alone"), "2026-10-30T20-39-05Z")
assert.ok(
  readFileSync(join(root, "away", "2026-10-30T20-39-05Z.png")).equals(
    readFileSync(join(root, "alone", "2026-10-30T20-39-05Z.png")),
  ),
  "an offline bot draws neither pin nor name tag",
)

placeBots({ 1: [10.5, groundAt(10, 16) + 1, 16.5] })
const trailDir = join(root, "trail")
stageFrame(trailDir, "2026-10-30T20-39-05Z")
placeBots({ 1: [22.5, groundAt(22, 16) + 1, 16.5] })
const trailEnd = stageFrame(trailDir, "2026-10-30T20-39-35Z")
const trailLayer = decodePng(readFileSync(join(trailDir, "terrain", "2026-10-30T20-39-35Z.png"))).pixels
const trailFrame = decodePng(readFileSync(join(trailDir, "2026-10-30T20-39-35Z.png"))).pixels
const trailProject = projectBall(trailEnd.bounds, 320, trailEnd.bounds.angle)
const [from, to] = [trailProject(10.5, groundAt(10, 16) + 1, 16.5), trailProject(22.5, groundAt(22, 16) + 1, 16.5)]
for (const t of [0.4, 0.5, 0.6]) {
  const at = (Math.round(from.py + (to.py - from.py) * t) * 320 + Math.round(from.px + (to.px - from.px) * t)) * 4
  assert.deepEqual([...trailFrame.subarray(at, at + 3)], [...trailLayer.subarray(at, at + 3)], "no trail between frames")
}

const oldFrames = join(root, "old-frames")
mkdirSync(oldFrames, { recursive: true })
for (const file of ["2026-10-30T20-39-05Z", "2026-10-30T20-39-35Z"]) {
  const meta = JSON.parse(readFileSync(join(frames, `${file}.json`), "utf8"))
  delete meta.bounds.angle
  delete meta.bounds.centerY
  writeFileSync(join(oldFrames, `${file}.json`), JSON.stringify(meta))
}
assert.equal(
  tweenFrames(oldFrames, ["2026-10-30T20-39-05Z.png", "2026-10-30T20-39-35Z.png"], {
    width: 320,
    fps: 10,
    secondsPerFrame: 0.2,
    outDir: join(root, "old-tween"),
  }),
  null,
  "top-down frames fall back to still frames",
)
assert.equal(interpolatePlayers({ players: [{ ...firstPlayer, hidden: true }] }, b, 0.5)[0].hidden, true)

console.log("recording ok")
