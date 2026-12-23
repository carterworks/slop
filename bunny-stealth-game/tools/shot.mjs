import { readFileSync, writeFileSync } from "node:fs"
import { deflateSync, crc32 } from "node:zlib"
import { boot, W, H } from "../web/blood.js"

const usage = `node tools/shot.mjs view MODEL ANIM OUT.png [t=0.3] [yaw=0.6] [pitch=0.2] [dist=4] [height=0.6] [flags=0]
node tools/shot.mjs turn MODEL ANIM OUT.png [...]     eight angles
node tools/shot.mjs strip MODEL ANIM OUT.png [span=1] eight moments
node tools/shot.mjs play MISSION SCRIPT OUT.png       a frame after each "keys seconds" step, such as "w 1, w+shift 2, e .1"
node tools/shot.mjs stage EYE TARGET OUT.png [t=0]   demo level; EYE and TARGET are x,y,z`

export const wasm = new URL("../web/bunny.wasm", import.meta.url)

export function open() {
  return boot(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasm)), {}).exports)
}

export function png(path, tiles, columns = 1) {
  const w = W * columns
  const h = H * Math.ceil(tiles.length / columns)
  const sheet = new Uint8Array(w * h * 4)
  tiles.forEach((tile, i) => {
    const left = (i % columns) * W
    const top = Math.floor(i / columns) * H
    for (let y = 0; y < H; y++) sheet.set(tile.subarray(y * W * 4, (y + 1) * W * 4), ((top + y) * w + left) * 4)
  })
  save(path, sheet, w, h)
}

// Writes RGBA pixels as a PNG without their alpha.
export function save(path, pixels, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) raw[y * (w * 3 + 1) + 1 + x * 3 + c] = pixels[(y * w + x) * 4 + c]
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w)
  head.writeUInt32BE(h, 4)
  head.set([8, 2], 8)
  writeFileSync(path, Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]))
}

function stage([eye, target, out, ...rest]) {
  const game = open()
  const o = { t: 0, ...Object.fromEntries(rest.map((pair) => pair.split("="))) }
  const at = [...eye.split(","), ...target.split(",")].map(Number)
  game.blood.app_stage(game.app, ...at, Number(o.t))
  png(out, [game.pixels()])
}

const keys = { space: 1, shift: 2, e: 4, f: 8, left: 512, right: 1024 }

/// `turn:0.5` turns the camera by that many radians over the step.
export function perform(game, script, each) {
  for (const step of script.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [combo, seconds = "0.1"] = step.split(/\s+/)
    const down = combo.split("+")
    const frames = Math.max(1, Math.round(Number(seconds) * 60))
    const amount = (name) => Number(down.find((k) => k.startsWith(`${name}:`))?.slice(name.length + 1) ?? 0) / frames
    const held = down.reduce((bits, k) => bits | (keys[k] ?? 0), 0)
    const x = down.includes("d") - down.includes("a")
    const y = down.includes("w") - down.includes("s")
    for (let i = 0; i < frames; i++) {
      game.blood.app_input(game.app, x, y, amount("turn"), amount("tilt"), 0, held)
      game.blood.app_frame(game.app, 1 / 60)
    }
    each?.(step)
  }
}

if (import.meta.main && process.argv[2] === "play") {
  const [, , , mission, script, out] = process.argv
  const game = open()
  const shots = []
  game.blood.app_mission(game.app, Number(mission))
  const start = performance.now()
  perform(game, script, () => shots.push(game.pixels().slice()))
  console.log(`${(performance.now() - start).toFixed(0)} ms`)
  png(out, shots, Math.min(shots.length, 3))
} else if (import.meta.main && process.argv[2] === "stage" && process.argv[5]) {
  stage(process.argv.slice(3))
} else if (import.meta.main) {
  const [mode, model, anim = "0", out, ...rest] = process.argv.slice(2)
  const game = open()
  const items = game.shelf()
  const item = items.findIndex((i) => i.name === model)
  if (!["view", "turn", "strip"].includes(mode) || item < 0 || !out) {
    console.error(`${usage}\nmodels: ${items.map((i) => i.name).join(" ")}`)
    process.exit(2)
  }
  const named = items[item].anims.indexOf(anim)
  const move = named >= 0 ? named : Number(anim)
  const o = { t: 0.3, yaw: 0.6, pitch: 0.2, dist: 4, height: 0.6, flags: 0, span: 1 }
  for (const pair of rest) {
    const [key, value] = pair.split("=")
    o[key] = Number(value)
  }
  const shot = (t, yaw) => {
    game.blood.app_view(game.app, item, move, t, yaw, o.pitch, o.dist, o.height, o.flags)
    return game.pixels().slice()
  }
  const eight = [0, 1, 2, 3, 4, 5, 6, 7]
  if (mode === "view") png(out, [shot(o.t, o.yaw)])
  if (mode === "turn") png(out, eight.map((i) => shot(o.t, (i * Math.PI) / 4)), 4)
  if (mode === "strip") png(out, eight.map((i) => shot((i / 8) * o.span, o.yaw)), 4)
}
