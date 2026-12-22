import type { GameDef, Json } from "../api.ts"
import type { Rng } from "../rng.ts"
import type { InputFrame, Minigame } from "./types.ts"
import { SCREEN_H } from "./types.ts"

const BIRD_X = 22
const BIRD_R = 4
const GATE_HALF_W = 5
const GATE_SPACING = 46
const GATE_COUNT = 4
const GRAVITY = 0.045
const FLAP_VY = -1.35
const MAX_VY = 4
const START_GAP = 46
const MIN_GAP = 34
const START_SPEED = 0.55
const MAX_SPEED = 0.9
const GAP_STEP = 0.5
const SPEED_STEP = 0.014
const GAP_REACH = 12

export interface HopGate {
  x: number
  y: number
  h: number
  passed: boolean
}

export interface HopState {
  tick: number
  birdY: number
  birdVy: number
  gates: HopGate[]
  score: number
  speed: number
  gapH: number
  over: boolean
  deathX: number
  deathY: number
  lastScoreTick: number
  flapTick: number
}

const def: GameDef = {
  id: "hop",
  name: "Hoppy Gap",
  tagline: "One button, zero flight school.",
  price: 0,
  currency: "site",
  adMultiplier: 1,
  goodScore: 15,
  buttons: ["tap"],
  controls: "Space or tap to flap",
  starterProgram: [
    "// Hoppy Gap starter: flap when the bird sags below the gap",
    "while (true) {",
    "  const s = await see()",
    '  if (s.phase === "ad") {',
    "    if (s.ad ? s.ad.closable : s.t > 15.5) closeAd()",
    "    continue",
    "  }",
    '  if (s.phase !== "game") continue',
    "  if (s.bird && s.gap && s.bird.y > s.gap.y + 8) tap()",
    "}",
  ].join("\n"),
}

const clampGap = (rng: Rng, h: number, near: number): number => {
  const low = h / 2 + 8
  const high = SCREEN_H - h / 2 - 8
  return rng.range(Math.max(low, near - GAP_REACH), Math.min(high, near + GAP_REACH))
}

const create = (rng: Rng): HopState => {
  const gates: HopGate[] = []
  let near = 80
  for (let i = 0; i < GATE_COUNT; i++) {
    const gate: HopGate = { x: 78 + i * GATE_SPACING, y: 0, h: START_GAP, passed: false }
    gate.y = clampGap(rng, START_GAP, near)
    near = gate.y
    gates.push(gate)
  }
  return {
    tick: 0,
    birdY: 80,
    birdVy: 0,
    gates,
    score: 0,
    speed: START_SPEED,
    gapH: START_GAP,
    over: false,
    deathX: BIRD_X,
    deathY: 80,
    lastScoreTick: 0,
    flapTick: 0,
  }
}

const die = (state: HopState): true => {
  state.over = true
  state.deathX = BIRD_X
  state.deathY = state.birdY
  return true
}

const step = (state: HopState, input: InputFrame, rng: Rng): boolean => {
  if (state.over) return false
  state.tick++

  if ((input.pressed & 1) !== 0) {
    state.birdVy = FLAP_VY
    state.flapTick = state.tick
  }
  state.birdVy = Math.min(MAX_VY, state.birdVy + GRAVITY)
  state.birdY += state.birdVy

  if (state.birdY < BIRD_R) {
    state.birdY = BIRD_R
    return die(state)
  }
  if (state.birdY > SCREEN_H - BIRD_R) {
    state.birdY = SCREEN_H - BIRD_R
    return die(state)
  }

  const gates = state.gates
  for (let i = 0; i < gates.length; i++) {
    const gate = gates[i]!
    gate.x -= state.speed
    if (!gate.passed && gate.x + GATE_HALF_W < BIRD_X - BIRD_R) {
      gate.passed = true
      state.score++
      state.lastScoreTick = state.tick
    }
    if (Math.abs(gate.x - BIRD_X) <= GATE_HALF_W + BIRD_R) {
      const top = gate.y - gate.h / 2
      const bottom = gate.y + gate.h / 2
      if (state.birdY - BIRD_R < top || state.birdY + BIRD_R > bottom) return die(state)
    }
  }

  state.gapH = Math.max(MIN_GAP, START_GAP - state.score * GAP_STEP)
  state.speed = Math.min(MAX_SPEED, START_SPEED + state.score * SPEED_STEP)

  let rightmost = -Infinity
  let nearY = 80
  let stale = false
  for (let i = 0; i < gates.length; i++) {
    const gate = gates[i]!
    if (gate.x > rightmost) {
      rightmost = gate.x
      nearY = gate.y
    }
    if (gate.x <= -GATE_SPACING) stale = true
  }
  if (stale) {
    for (let i = 0; i < gates.length; i++) {
      const gate = gates[i]!
      if (gate.x > -GATE_SPACING) continue
      gate.x = rightmost + GATE_SPACING
      gate.y = clampGap(rng, state.gapH, nearY)
      gate.h = state.gapH
      gate.passed = false
      rightmost = gate.x
      nearY = gate.y
    }
  }
  return false
}

const score = (state: HopState): number => state.score

const observe = (
  state: HopState,
): { readonly vision: { readonly [k: string]: Json }; readonly motion: { readonly [k: string]: Json } } => {
  const live: HopGate[] = []
  for (let i = 0; i < state.gates.length; i++) {
    const gate = state.gates[i]!
    if (!gate.passed) live.push(gate)
  }
  live.sort((a, b) => a.x - b.x)
  const next = live[0] ?? state.gates[0]!
  const gates: Json[] = []
  for (let i = 0; i < live.length && i < 3; i++) {
    const gate = live[i]!
    gates.push({ x: gate.x, y: gate.y, h: gate.h })
  }
  return {
    vision: {
      bird: { x: BIRD_X, y: state.birdY },
      gap: { x: next.x, y: next.y, h: next.h },
      gates,
    },
    motion: {
      bird: { vy: state.birdVy },
      speed: state.speed,
    },
  }
}

export const hop: Minigame<HopState> = { def, create, step, score, observe }
