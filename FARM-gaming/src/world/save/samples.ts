import { Result } from "effect"
import { gameById } from "../../games/registry.ts"
import { bux } from "../../lib/money.ts"
import type { Command } from "../commands.ts"
import { createWorldStore, memoryPersistence, type WorldStore } from "../store.ts"
import type { World } from "../types.ts"

/** Fixed clock, so frozen samples are byte-for-byte reproducible. */
const EPOCH = Date.UTC(2006, 4, 13, 19, 0, 0)

function play(build: (run: (cmd: Command) => void, store: WorldStore) => void): World {
  let t = EPOCH
  const store = createWorldStore({ persistence: memoryPersistence(), now: () => t, saveDelayMs: 0 })
  build((cmd) => {
    t += 61_000
    const r = store.dispatch(cmd)
    if (Result.isFailure(r)) throw new Error(`sample command ${cmd.type} failed: ${r.failure._tag}`)
  }, store)
  // As stored: JSON drops undefined fields, exactly like localStorage does.
  return JSON.parse(JSON.stringify(store.getState())) as World
}

type Run = (cmd: Command) => void

const signUp = (run: Run) => {
  run({ type: "signUp", username: "tess_2006", displayName: "Tess", password: "hunter22" })
  run({ type: "browser", command: { type: "openTab", url: "http://mail.omnivore.com/" } })
  run({ type: "browser", command: { type: "navigate", tabId: 1, url: "http://search.fetch.com/" } })
  run({ type: "readMail", id: 1 })
}

const join = (run: Run) => {
  run({ type: "joinBux" })
  run({ type: "linkBank" })
  run({ type: "recordGame", game: "math", score: gameById("math").parScore, by: "human" })
}

/** Plays human games until there's enough Bux to cash out `dollars`, then cashes out. */
const earn = (run: Run, store: WorldStore, dollars: number) => {
  const target = bux(dollars * 100 * 1.25)
  while ((store.getState().profile?.bux?.balance ?? 0) < target) {
    run({ type: "recordGame", game: "math", score: gameById("math").parScore * 3, by: "human" })
  }
  run({ type: "cashOut", amount: bux(Number.MAX_SAFE_INTEGER) })
}

const farm = (run: Run, store: WorldStore) => {
  earn(run, store, 200)
  run({ type: "buyUpgrade", upgrade: "farmhand" })
  run({ type: "installFarm" })
  run({ type: "buyUpgrade", upgrade: "slots" })
  run({ type: "setSlot", index: 0, game: "bonk", enabled: true })
  run({
    type: "saveProgram",
    game: "bonk",
    program: [
      {
        when: { block: "critter", params: { kind: "gopher", which: "first" } },
        do: { block: "bonk", params: {} },
      },
      { when: { block: "always", params: {} }, do: { block: "wait", params: { ms: "100" } } },
    ],
  })
  run({ type: "moveMail", id: 1, folder: "trash" })
}

/**
 * One save per stage of a playthrough, covering every section and variant of
 * the save (null and filled profile, membership, farm, CAPTCHA states, win).
 * Append new stages; editing an existing one changes its frozen shape.
 */
export function buildSamples(): Record<string, World> {
  return {
    fresh: play(() => {}),
    signed: play((run) => signUp(run)),
    member: play((run) => {
      signUp(run)
      join(run)
    }),
    farmer: play((run, store) => {
      signUp(run)
      join(run)
      farm(run, store)
    }),
    captcha: play((run, store) => {
      signUp(run)
      join(run)
      farm(run, store)
      while (store.getState().profile?.bux?.captcha.status !== "required") {
        run({ type: "recordGame", game: "bonk", score: 50, by: "bot" })
      }
    }),
    won: play((run, store) => {
      signUp(run)
      join(run)
      farm(run, store)
      earn(run, store, 2100)
      run({ type: "buyUpgrade", upgrade: "hunter2" })
      run({ type: "setAdmin", setting: "comicSans", on: true })
      run({ type: "signOut" })
    }),
  }
}
