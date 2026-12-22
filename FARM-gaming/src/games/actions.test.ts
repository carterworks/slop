import { describe, expect, it } from "vitest"
import {
  botView,
  checkAction,
  choice,
  ref,
  range,
  noArg,
  parseAction,
  verb,
  type GameModel,
} from "./contract.ts"

type A = { bonk: number } | { sort: "spam" | "inbox" } | { close: number } | { stop: true }
const model: GameModel<{ t: number }, A> = {
  durationMs: 1000,
  init: () => ({ t: 0 }),
  tick: (s, dt) => ({ t: s.t + dt }),
  act: (s) => s,
  elapsed: (s) => s.t,
  score: () => 7,
  finished: () => false,
  view: () => ({ holes: 9 }),
  actions: {
    bonk: verb(range("hole", 0, 8), "Bonk a hole."),
    sort: verb(choice("folder", ["spam", "inbox"]), "Sort the mail."),
    close: verb(ref("id"), "Close a pop-up."),
    stop: verb(noArg, "Stop the needle."),
  },
}

describe("game actions", () => {
  it("turns a verb and its argument into the game's action", () => {
    expect(parseAction(model, "bonk", 3)).toEqual({ ok: true, action: { bonk: 3 } })
    expect(parseAction(model, "sort", "spam")).toEqual({ ok: true, action: { sort: "spam" } })
    expect(parseAction(model, "close", 41)).toEqual({ ok: true, action: { close: 41 } })
    expect(parseAction(model, "stop")).toEqual({ ok: true, action: { stop: true } })
  })

  it("explains an unknown verb by listing the ones this game takes", () => {
    expect(parseAction(model, "bonkk", 3)).toEqual({
      ok: false,
      message: expect.stringContaining('act("bonk", hole)'),
    })
  })

  it("explains a bad argument with its range", () => {
    expect(parseAction(model, "bonk", 9)).toEqual({
      ok: false,
      message: expect.stringMatching(/hole.*0 to 8/),
    })
    expect(parseAction(model, "bonk", 1.5).ok).toBe(false)
    expect(parseAction(model, "sort", "trash").ok).toBe(false)
    expect(parseAction(model, "close", -1).ok).toBe(false)
    expect(parseAction(model, "stop", 3).ok).toBe(false)
  })

  it("checks a UI's action object by the same rules", () => {
    expect(checkAction(model, { bonk: 2 }).ok).toBe(true)
    for (const bad of [null, 42, "stop", { bonk: 2, sort: "spam" }, { x: 1 }, [1]])
      expect(checkAction(model, bad).ok).toBe(false)
  })

  it("gives bots the shared fields first, then the game's own", () => {
    expect(botView(model, model.init(1 as never), 35)).toEqual({
      msLeft: 1000,
      score: 7,
      over: false,
      lag: 35,
      holes: 9,
    })
  })
})
