import assert from "node:assert/strict"
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { recorder } from "../web/tape.js"
import { moments, timeline } from "./replay.mjs"
import { open, perform, wasm } from "./shot.mjs"

test("a taped session replays to the same picture, with its notes in place", () => {
  const live = open()
  const words = []
  const tape = recorder(live.blood, (w) => words.push(w))
  const game = { ...live, blood: tape.blood }
  tape.blood.app_mission(live.app, 0)
  perform(game, "w 0.7, w+space 0.5, v .1")
  tape.note("puff missed")
  perform(game, "d+turn:1 1.2, f .5")

  const folder = mkdtempSync(join(tmpdir(), "tape-"))
  try {
    copyFileSync(wasm, `${folder}/bunny.wasm`)
    writeFileSync(`${folder}/tape`, Buffer.concat([...words, Buffer.from([0, 0, 0, 0, 1])]))
    let last
    for (const m of moments(folder)) last = m
    assert.ok(Buffer.compare(Buffer.from(last.pixels()), Buffer.from(live.pixels())) === 0)
    assert.ok(Math.abs(last.t - 3) < 0.05)
    assert.match(timeline(folder).join("\n"), /00:01\.3 {2}NOTE {2}"puff missed"/)
  } finally {
    rmSync(folder, { recursive: true })
  }
})
