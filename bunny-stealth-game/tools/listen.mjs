import { readFileSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { isMainThread, parentPort, Worker } from "node:worker_threads"

const usage = `node tools/listen.mjs cue NAME OUT.wav [gain=1] [pan=0] [pitch=1]
node tools/listen.mjs mood NAME OUT.wav [seconds=30] [tension=0]
node tools/listen.mjs scene OUT.wav SECONDS 0:mood:Sneak:0.2 6:cue:Spotted 6.4:mood:Alert:0.5 ...
node tools/listen.mjs levels [NAME ...]     measures every cue and mood, or just these
node tools/listen.mjs speed      times the Alert mood with ten cues firing each second`

export const RATE = 44100
const HOP = 128

const listOf = (name) => {
  const source = readFileSync(new URL("../audio/cues.blood", import.meta.url), "utf8")
  const body = source.split(`pub enum ${name} {`)[1].split("}")[0]
  return body.replace(/\/\/.*/g, "").split(",").map((s) => s.trim()).filter(Boolean)
}
export const cues = listOf("Cue")
export const moods = listOf("Mood")

export function player(rate = RATE, seed = 1) {
  const module = new WebAssembly.Module(readFileSync(new URL("../web/bunny.wasm", import.meta.url)))
  const blood = new WebAssembly.Instance(module, {}).exports
  blood.__wasm_call_ctors?.()
  const size = blood.snd_size()
  const state = blood.blood_alloc(size, 16) >>> 0
  new Uint8Array(blood.memory.buffer, state, size).fill(0)
  const left = blood.blood_alloc(HOP * 8, 16) >>> 0
  const right = left + HOP * 4
  blood.snd_init(state, rate)
  blood.snd_seed(state, seed)
  const id = (list, name) => {
    const at = list.findIndex((n) => n.toLowerCase() === String(name).toLowerCase())
    if (at < 0) throw new Error(`${name} is not one of ${list.join(" ")}`)
    return at
  }
  return {
    cue: (name, gain = 1, pan = 0, pitch = 1) => blood.snd_cue(state, id(cues, name), gain, pan, pitch),
    mood: (name, tension = 0) => blood.snd_mood(state, id(moods, name), tension),
    render(seconds) {
      const hops = Math.ceil((seconds * rate) / HOP)
      const out = [new Float32Array(hops * HOP), new Float32Array(hops * HOP)]
      for (let i = 0; i < hops; i++) {
        blood.snd_render(state, left, HOP, right, HOP)
        out[0].set(new Float32Array(blood.memory.buffer, left, HOP), i * HOP)
        out[1].set(new Float32Array(blood.memory.buffer, right, HOP), i * HOP)
      }
      return out
    },
  }
}

export function wav(path, [left, right], rate = RATE) {
  const out = Buffer.alloc(44 + left.length * 4)
  out.write("RIFF", 0)
  out.writeUInt32LE(36 + left.length * 4, 4)
  out.write("WAVEfmt ", 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(2, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 4, 28)
  out.writeUInt16LE(4, 32)
  out.writeUInt16LE(16, 34)
  out.write("data", 36)
  out.writeUInt32LE(left.length * 4, 40)
  for (let i = 0; i < left.length; i++) {
    out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), 44 + i * 4)
    out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), 46 + i * 4)
  }
  writeFileSync(path, out)
}

const SIZE = 4096
const COS = Float64Array.from({ length: SIZE }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE))
const SIN = Float64Array.from({ length: SIZE }, (_, i) => -Math.sin((2 * Math.PI * i) / SIZE))

// Transforms both sides at once, as one complex signal, and returns their summed power.
function spectrum(left, right, at) {
  const re = new Float64Array(SIZE)
  const im = new Float64Array(SIZE)
  for (let i = 0; i < SIZE; i++) {
    const fade = 0.5 - 0.5 * COS[i]
    re[i] = (left[at + i] ?? 0) * fade
    im[i] = (right[at + i] ?? 0) * fade
  }
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) [re[i], re[j], im[i], im[j]] = [re[j], re[i], im[j], im[i]]
  }
  for (let len = 2; len <= SIZE; len *= 2)
    for (let from = 0; from < SIZE; from += len)
      for (let k = 0; k < len / 2; k++) {
        const c = COS[(k * SIZE) / len]
        const d = SIN[(k * SIZE) / len]
        const a = from + k
        const b = a + len / 2
        const r = re[b] * c - im[b] * d
        const s = re[b] * d + im[b] * c
        re[b] = re[a] - r
        im[b] = im[a] - s
        re[a] += r
        im[a] += s
      }
  return Float64Array.from({ length: SIZE / 2 }, (_, i) => {
    const j = (SIZE - i) % SIZE
    return (re[i] ** 2 + im[i] ** 2 + re[j] ** 2 + im[j] ** 2) / 2
  })
}

const db = (x) => 20 * Math.log10(Math.max(x, 1e-9))

const aWeight = (f) => {
  const s = f * f
  return (1.2589 * 12194 ** 2 * s * s) / ((s + 20.6 ** 2) * Math.sqrt((s + 107.7 ** 2) * (s + 737.9 ** 2)) * (s + 12194 ** 2) || 1)
}
const EAR = Float64Array.from({ length: SIZE / 2 }, (_, i) => aWeight((i * RATE) / SIZE) ** 2)

// `rms` and `loud` (the same as an ear weighs it) describe the loudest tenth of a second.
export function measure([left, right], rate = RATE) {
  let peak = 0
  let sum = 0
  for (let i = 0; i < left.length; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
    sum += left[i] + right[i]
  }
  const loud = (floor) => {
    let end = 0
    for (let i = 0; i < left.length; i++) if (Math.max(Math.abs(left[i]), Math.abs(right[i])) > peak * floor) end = i + 1
    return end
  }
  const end = loud(0.01)
  const bins = new Float64Array(SIZE / 2)
  let rms = 0
  let ear = 0
  let whole = 0
  for (let i = 0; i < left.length; i++) whole += (left[i] ** 2 + right[i] ** 2) / 2 / left.length
  for (let at = 0; at < Math.max(end, 1); at += SIZE / 2) {
    let power = 0
    for (let i = at; i < Math.min(at + SIZE, left.length); i++) power += (left[i] ** 2 + right[i] ** 2) / 2 / SIZE
    let heard = 0
    let all = 1e-30
    spectrum(left, right, at).forEach((p, i) => {
      bins[i] += p
      all += p
      heard += p * EAR[i]
    })
    rms = Math.max(rms, power)
    ear = Math.max(ear, (power * heard) / all)
  }
  const total = bins.reduce((a, b) => a + b, 1e-30)
  return {
    peak: db(peak),
    rms: db(Math.sqrt(rms)),
    loud: db(Math.sqrt(ear)),
    whole: db(Math.sqrt(whole)),
    seconds: end / rate,
    centroid: bins.reduce((a, p, i) => a + p * i, 0) / total * (rate / SIZE),
    strongest: bins.indexOf(bins.reduce((a, b) => Math.max(a, b))) * (rate / SIZE),
    dc: sum / left.length / 2,
    tail: db(Math.max(...left.slice(-RATE / 10).map(Math.abs))),
  }
}

const row = (name, m) =>
  `${name.padEnd(13)} peak ${m.peak.toFixed(1).padStart(6)} dB  rms ${m.rms.toFixed(1).padStart(6)} dB  loud ${m.loud.toFixed(1).padStart(6)} dBA  whole ${m.whole.toFixed(1).padStart(6)} dB  ` +
  `${m.seconds.toFixed(2).padStart(6)} s  centroid ${m.centroid.toFixed(0).padStart(5)} Hz  ` +
  `strongest ${m.strongest.toFixed(0).padStart(5)} Hz  dc ${m.dc.toFixed(5).padStart(8)}  end ${m.tail.toFixed(0).padStart(4)} dB`

export function renderCue(name, ...how) {
  const p = player()
  p.cue(name, ...how)
  return p.render(6)
}

export function renderMood(name, seconds = 30, tension = 0) {
  const p = player()
  p.mood(name, tension)
  return p.render(seconds)
}

function speed() {
  const p = player()
  p.mood("Alert", 1)
  p.render(2)
  const seconds = 40
  const start = performance.now()
  const blocks = []
  for (let i = 0; i < seconds; i++) {
    for (let k = 0; k < 10; k++) p.cue(cues[(i * 10 + k) % cues.length])
    for (let k = 0; k < 344; k++) {
      const from = performance.now()
      p.render(HOP / RATE)
      blocks.push(performance.now() - from)
    }
  }
  const spent = (performance.now() - start) / 1000
  blocks.sort((a, b) => a - b)
  const slow = [0.5, 0.99, 0.999, 1].map((q) => blocks[Math.ceil(q * blocks.length) - 1].toFixed(2))
  console.log(`rendered ${seconds} s in ${spent.toFixed(3)} s: ${((spent / seconds) * 100).toFixed(2)}% of real time. A 128-frame block has 2.90 ms and took ${slow[0]} (median), ${slow[1]} (99%), ${slow[2]} (99.9%), ${slow[3]} (worst)`)
}

const measureJob = ({ name, tension }) =>
  tension === undefined ? row(name, measure(renderCue(name))) : row(`${name} ${tension}`, measure(renderMood(name, 60, tension)))

async function levels(only) {
  const wanted = (name) => !only.length || only.some((n) => n.toLowerCase() === name.toLowerCase())
  const jobs = [
    ...cues.map((name) => ({ name })),
    ...moods.slice(1).flatMap((name) => [0, 1].map((tension) => ({ name, tension }))),
  ].filter((job) => wanted(job.name))
  const rows = []
  let next = 0
  const crew = Math.min(6, availableParallelism(), jobs.length)
  await Promise.all(Array.from({ length: crew }, () => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url))
    const send = () => (next < jobs.length ? worker.postMessage({ at: next, job: jobs[next++] }) : worker.terminate().then(done))
    worker.on("error", fail)
    worker.on("message", ({ at, text }) => {
      rows[at] = text
      send()
    })
    send()
  })))
  console.log(rows.join("\n"))
}

if (!isMainThread) parentPort.on("message", ({ at, job }) => parentPort.postMessage({ at, text: measureJob(job) }))
else if (import.meta.main) {
  const [mode, ...rest] = process.argv.slice(2)
  const show = (name, path, sound) => {
    wav(path, sound)
    console.log(row(name, measure(sound)))
  }
  if (mode === "cue" && rest.length > 1) show(rest[0], rest[1], renderCue(rest[0], ...rest.slice(2).map(Number)))
  else if (mode === "mood" && rest.length > 1) show(rest[0], rest[1], renderMood(rest[0], ...rest.slice(2).map(Number)))
  else if (mode === "scene" && rest.length > 2) {
    const p = player()
    const [path, seconds, ...events] = rest
    const parts = []
    let now = 0
    const until = (t) => {
      if (t > now) parts.push(p.render(t - now))
      now = Math.max(now, t)
    }
    for (const event of events) {
      const [t, kind, name, ...how] = event.split(":")
      until(Number(t))
      p[kind](name, ...how.map(Number))
    }
    until(Number(seconds))
    const join = (side) => Float32Array.from(parts.flatMap((part) => [...part[side]]))
    show("scene", path, [join(0), join(1)])
  } else if (mode === "levels") await levels(rest)
  else if (mode === "speed") speed()
  else {
    console.error(`${usage}\ncues: ${cues.join(" ")}\nmoods: ${moods.join(" ")}`)
    process.exit(2)
  }
}
