import { createSignal } from "solid-js"

export type SoundName =
  | "tap"
  | "point"
  | "over"
  | "paid"
  | "purchase"
  | "flagged"
  | "error"
  | "email"
  | "cash"
  | "suspend"

const MUTE_KEY = "clickfarm.muted"
const VOLUME = 0.14

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1"
  } catch {
    return false
  }
}

export const [muted, setMutedSignal] = createSignal(readMuted())

let ctx: AudioContext | null = null
let master: GainNode | null = null
let unlocked = false

function audioContext(): AudioContext | null {
  // WebKit rejects a context created outside a gesture; game events fire without one.
  if (!unlocked || typeof AudioContext === "undefined") return null
  if (!ctx) {
    try {
      ctx = new AudioContext()
      master = ctx.createGain()
      master.gain.value = muted() ? 0 : VOLUME
      master.connect(ctx.destination)
    } catch {
      ctx = null
      master = null
      return null
    }
  }
  if (ctx.state === "suspended") void ctx.resume().catch(() => {})
  return ctx
}

/** Browsers only allow audio after a gesture; call once from app boot. */
export function installAudioUnlock(): void {
  if (typeof addEventListener === "undefined") return
  const unlock = () => {
    unlocked = true
    audioContext()
  }
  addEventListener("pointerdown", unlock, { capture: true, once: true })
  addEventListener("keydown", unlock, { capture: true, once: true })
}

export function setMuted(value: boolean): void {
  setMutedSignal(value)
  if (master && ctx) master.gain.setTargetAtTime(value ? 0 : VOLUME, ctx.currentTime, 0.02)
  try {
    localStorage.setItem(MUTE_KEY, value ? "1" : "0")
  } catch {
    // Preferences are best-effort.
  }
}

export function toggleMute(): void {
  setMuted(!muted())
}

interface ToneOptions {
  readonly type?: OscillatorType
  readonly from: number
  readonly to?: number
  readonly duration: number
  readonly gain?: number
  readonly delay?: number
}

function tone({ type = "sine", from, to = from, duration, gain = 0.5, delay = 0 }: ToneOptions): void {
  if (muted()) return
  const audio = audioContext()
  if (!audio || !master) return
  const start = audio.currentTime + delay
  const osc = audio.createOscillator()
  const env = audio.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(from, start)
  if (to !== from) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + duration)
  env.gain.setValueAtTime(0.0001, start)
  env.gain.exponentialRampToValueAtTime(gain, start + 0.008)
  env.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  osc.connect(env)
  env.connect(master)
  osc.start(start)
  osc.stop(start + duration + 0.02)
}

export function playSound(name: SoundName): void {
  switch (name) {
    case "tap":
      tone({ type: "triangle", from: 620, duration: 0.045, gain: 0.25 })
      break
    case "point":
      tone({ type: "sine", from: 880, to: 1320, duration: 0.09, gain: 0.3 })
      break
    case "over":
      tone({ type: "sawtooth", from: 180, to: 70, duration: 0.28, gain: 0.3 })
      break
    case "paid":
      tone({ type: "square", from: 1180, duration: 0.06, gain: 0.2 })
      tone({ type: "square", from: 1560, duration: 0.07, gain: 0.2, delay: 0.06 })
      tone({ type: "sine", from: 2100, duration: 0.16, gain: 0.18, delay: 0.13 })
      break
    case "purchase":
      tone({ type: "sine", from: 392, duration: 0.14, gain: 0.22 })
      tone({ type: "sine", from: 494, duration: 0.14, gain: 0.2, delay: 0.07 })
      tone({ type: "sine", from: 587, duration: 0.2, gain: 0.18, delay: 0.14 })
      break
    case "flagged":
      tone({ type: "square", from: 440, to: 320, duration: 0.18, gain: 0.22 })
      tone({ type: "square", from: 440, to: 320, duration: 0.18, gain: 0.22, delay: 0.24 })
      break
    case "suspend":
      tone({ type: "square", from: 300, to: 180, duration: 0.3, gain: 0.22 })
      tone({ type: "sawtooth", from: 220, to: 120, duration: 0.34, gain: 0.16, delay: 0.18 })
      break
    case "email":
      tone({ type: "sine", from: 784, duration: 0.1, gain: 0.22 })
      tone({ type: "sine", from: 1175, duration: 0.16, gain: 0.18, delay: 0.09 })
      break
    case "cash":
      tone({ type: "triangle", from: 988, duration: 0.07, gain: 0.2 })
      tone({ type: "triangle", from: 1319, duration: 0.07, gain: 0.2, delay: 0.07 })
      tone({ type: "sine", from: 1760, duration: 0.18, gain: 0.16, delay: 0.14 })
      break
    case "error":
      tone({ type: "sawtooth", from: 140, to: 90, duration: 0.22, gain: 0.25 })
      break
  }
}
