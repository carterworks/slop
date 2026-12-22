import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { boot, W, H } from "../web/blood.js"
import { replay } from "../web/tape.js"
import { cues } from "./listen.mjs"
import { png } from "./shot.mjs"

const usage = `SESSION is a folder in playtests/, or "latest". Times are seconds into the session.
node tools/replay.mjs SESSION                        what happened, and when
node tools/replay.mjs SESSION sheet OUT.png T ...    the screen at each time
node tools/replay.mjs SESSION clip OUT.mp4 FROM TO   video without sound`

const home = new URL("../playtests/", import.meta.url).pathname
const SCENES = ["title", "select", "play", "paused", "caught", "results"]
const PHASES = ["hidden", "caution", "evade", "alert"]
const MINDS = ["patrol", "curious", "investigate", "search", "startled", "radio", "chase", "sneezing", "munching", "dozing", "asleep", "waking"]
const FIELDS = ["scene", "mission", "ending", "phase", "x", "y", "z", "yaw", "camYaw", "camPitch", "speed", "pluck", "light", "aware", "foxAway", "foxMind", "grounded", "low", "busy", "sandwiches", "pebbles", "carried", "placed"]
/// A press (for a leap, a release) that never got its sound did nothing, which is worth knowing about the controls.
const PRESSES = { 1: ["leap", ["Leap"]], 4: ["act", ["PickFlower", "PlaceFlower", "Drag"]], 8: ["lavender", ["Throw"]], 32: ["thump", ["Thump"]], 128: ["eat", ["Eat"]], 512: ["give", ["GiveSandwich"]] }
const TOLD = new Set(["Spotted", "NetCatch", "LaserTrip", "CameraLock", "FoxYawn", "Sneeze", "LampBreak", "PickFlower", "PlaceFlower", "ExitOpen", "Eat", "GiveSandwich", "Caught", "Rank", "Thump", "Throw", "AllClear"])
const PATIENCE = 0.6

export function* moments(folder) {
  const module = new WebAssembly.Module(readFileSync(`${folder}/bunny.wasm`))
  const game = boot(new WebAssembly.Instance(module, {}).exports)
  const { blood, app } = game
  const out = blood.blood_alloc(4096, 16) >>> 0
  let t = 0
  let held = 0
  for (const { name, args, text } of replay(readFileSync(`${folder}/tape`), game)) {
    if (name === "note") yield { t, note: text }
    if (name === "app_input") held = args[5]
    if (name !== "app_frame") continue
    t += args[0]
    const floats = (n) => new Float32Array(blood.memory.buffer, out, n).slice()
    const now = Object.fromEntries([...floats(blood.app_report(app, out, 1024))].map((v, i) => [FIELDS[i], v]))
    const heard = [...floats(blood.app_sounds(app, out, 1024) * 4)].filter((_, i) => i % 4 === 0).map((c) => cues[c])
    yield { t, dt: args[0], held, now, heard, pixels: game.pixels }
  }
}

const clock = (t) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(1).padStart(4, "0")}`
const where = (s) => `at ${s.x.toFixed(1)},${s.y.toFixed(1)},${s.z.toFixed(1)}`

export function timeline(folder) {
  const lines = []
  const say = (t, what) => lines.push(`${clock(t)}  ${what}`)
  const presses = {}
  const waiting = []
  const spent = {}
  let was = { scene: 0, mission: 0, phase: 0 }
  let held = 0
  let slow = 0
  let frames = 0
  let last = 0
  let stay = null
  for (const m of moments(folder)) {
    if (m.note !== undefined) {
      say(m.t, m.note ? `NOTE  "${m.note}"  ${where(was)}` : `MARK  ${where(was)}`)
      continue
    }
    const { t, now, heard } = m
    last = t
    frames++
    if (m.dt > 1 / 30) slow++
    const fox = now.foxAway < 90 ? `nearest fox ${now.foxAway.toFixed(1)} m, ${MINDS[now.foxMind]}` : "no fox"
    if (now.scene !== was.scene || now.mission !== was.mission) say(t, `${SCENES[now.scene]}, mission ${now.mission + 1}`)
    if (now.scene === 2) {
      spent[now.mission] = (spent[now.mission] ?? 0) + m.dt
      if (now.phase !== was.phase) say(t, `foxes ${PHASES[now.phase]}  ${where(now)}`)
      for (const cue of heard) if (TOLD.has(cue)) say(t, `${cue}  ${where(now)}  ${fox}`)
      if (was.scene === 2) {
        for (const [bit, [name, sounds]] of Object.entries(PRESSES)) {
          const from = name === "leap" ? held & ~m.held : m.held & ~held
          if (from & bit) {
            presses[name] ??= { pressed: 0, ignored: 0 }
            presses[name].pressed++
            waiting.push({ name, sounds, until: t + PATIENCE, at: t, now, fox })
          }
        }
      }
      if (!stay || Math.hypot(now.x - stay.x, now.z - stay.z) > 1.5) stay = { x: now.x, z: now.z, t, told: false }
      else if (t - stay.t > 8 && !stay.told) {
        stay.told = true
        say(stay.t, `stays put for over 8 s  ${where(now)}  ${fox}`)
      }
    } else stay = null
    for (let i = waiting.length - 1; i >= 0; i--) {
      const w = waiting[i]
      if (w.sounds.some((s) => heard.includes(s))) waiting.splice(i, 1)
      else if (t > w.until || now.scene !== 2) {
        waiting.splice(i, 1)
        presses[w.name].ignored++
        say(w.at, `${w.name} tried, nothing happened  ${where(w.now)}${w.now.grounded ? "" : "  in the air"}${w.now.busy ? "  busy" : ""}  ${w.fox}`)
      }
    }
    held = m.held
    was = now
  }
  lines.sort((a, b) => a.slice(0, 7).localeCompare(b.slice(0, 7)))
  lines.push("")
  lines.push(`${clock(last)} long, ${frames} frames, ${slow} of them slower than 30 a second`)
  for (const [mission, time] of Object.entries(spent)) lines.push(`mission ${Number(mission) + 1}: played ${clock(time)}`)
  for (const [name, p] of Object.entries(presses)) lines.push(`${name}: ${p.pressed}, ignored ${p.ignored}`)
  return lines
}

export function screens(folder, times) {
  const wanted = times.map((at, i) => ({ at, i })).sort((a, b) => a.at - b.at)
  const out = []
  for (const m of moments(folder)) {
    while (wanted.length && m.pixels && m.t >= wanted[0].at) out[wanted.shift().i] = m.pixels().slice()
    if (!wanted.length) break
  }
  return out.filter(Boolean)
}

function clip(folder, path, from, to) {
  const rate = 30
  const frames = []
  for (const m of moments(folder)) {
    if (m.t > to) break
    if (m.pixels && m.t >= from + frames.length / rate) frames.push(Buffer.from(m.pixels()))
  }
  const run = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", rate, "-i", "-",
    "-vf", "scale=iw*2:ih*2:flags=neighbor", "-pix_fmt", "yuv420p", path], { input: Buffer.concat(frames), stdio: ["pipe", "inherit", "inherit"] })
  if (run.error) throw run.error
}

if (import.meta.main) {
  const [name, verb, out, ...times] = process.argv.slice(2)
  if (!name) console.log(usage)
  else {
    const folder = home + (name === "latest" ? readdirSync(home).sort().at(-1) : name)
    if (!verb) console.log(timeline(folder).join("\n"))
    else if (verb === "sheet") png(out, screens(folder, times.map(Number)), Math.min(times.length, 3))
    else if (verb === "clip") clip(folder, out, Number(times[0]), Number(times[1]))
    else console.log(usage)
  }
}
