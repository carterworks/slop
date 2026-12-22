import { onSettled } from "solid-js"
import type { GameId, ScreenRef } from "@farm/sim"
import { createRng, minigames } from "@farm/sim"
import { drawScreen } from "../../render/screen.ts"
import type { RenderTheme } from "../../render/types.ts"

const DEMO_THEME: RenderTheme = {
  dark: false,
  bg: "#f4f3f0",
  fg: "#14161a",
  muted: "#6b7078",
  accent: "#c2410c",
  good: "#0b7a4b",
  bad: "#c0322b",
}

/** The tile previews one fixed pose per game; deterministic so a wall of tiles never shimmers. */
const demoCache = new Map<GameId, ScreenRef>()

export function demoFrame(id: GameId): ScreenRef {
  const cached = demoCache.get(id)
  if (cached) return cached
  const game = minigames[id]
  const rng = createRng(0x9e37 + id.length * 7919)
  const buttons = game.def.buttons
  const bit = (name: string): number => {
    const index = buttons.indexOf(name)
    return index === -1 ? 0 : 1 << index
  }
  let state = game.create(rng)
  let held = 0
  let score = 0
  for (let tick = 0; tick < 420; tick++) {
    let next = 0
    if (id === "hop") {
      if (tick % 48 < 2) next = bit("tap")
    } else if (id === "stack") {
      if (tick % 44 === 22) next = bit("tap")
    } else if (id === "lanes") {
      next = tick % 76 < 38 ? bit("left") : bit("right")
    } else {
      next = tick % 68 < 34 ? bit("left") : bit("right")
    }
    const pressed = next & ~held
    held = next
    const ended = game.step(state, { held, pressed }, rng)
    score = game.score(state)
    if (ended) {
      state = game.create(rng)
      held = 0
    }
  }
  const frame: ScreenRef = {
    game: id,
    phase: "game",
    state,
    ad: null,
    score,
    phaseTicks: 120,
  }
  demoCache.set(id, frame)
  return frame
}

/**
 * A real in-game screenshot, printed on a key-art card: the 9:16 frame is too tall to
 * fill a landscape tile, and a landscape crop is mostly empty sky.
 */
export function GameThumb(props: { game: GameId; name: string }) {
  let canvas: HTMLCanvasElement | undefined

  onSettled(() => {
    const element = canvas
    if (!element) return
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    element.width = Math.round(rect.width * dpr)
    element.height = Math.round(rect.height * dpr)
    const ctx = element.getContext("2d")
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawScreen(ctx, demoFrame(props.game), {
      width: rect.width,
      height: rect.height,
      quality: "thumb",
      time: 0,
      theme: DEMO_THEME,
    })
    element.dataset.thumbDrawn = "true"
  })

  return (
    <span class={`pc-shot pc-shot-${props.game}`}>
      <canvas
        ref={(element) => {
          canvas = element
        }}
        class="pc-shot-canvas pc-thumb-canvas"
        data-game={props.game}
        aria-label={`${props.name} screenshot`}
      />
      <span class="pc-shot-glare" aria-hidden="true" />
    </span>
  )
}
