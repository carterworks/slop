import assert from "node:assert/strict"
import { test } from "node:test"
import { cues, measure, moods, player, RATE, renderCue } from "./listen.mjs"

const CEILING_DB = -0.9

test("every cue is heard, stays under the ceiling and dies away", () => {
  for (const name of cues) {
    const m = measure(renderCue(name))
    assert.ok(m.peak > -30 && m.peak < CEILING_DB, `${name} peaks at ${m.peak} dB`)
    assert.ok(m.tail < -80, `${name} still sounds after six seconds, at ${m.tail} dB`)
  }
})

test("every mood survives a storm of loud cues without clipping", () => {
  for (const mood of moods) {
    const p = player()
    p.mood(mood, 1)
    for (let i = 0; i < 40; i++) {
      p.cue(cues[(i * 7) % cues.length], 2, (i % 5) / 2 - 1, 0.5 + (i % 4) / 2)
      const m = measure(p.render(0.1))
      assert.ok(m.peak > -60 && m.peak < CEILING_DB, `${mood} reaches ${m.peak} dB`)
    }
  }
})

test("the alert cuts in at once, but calmer moods wait for the bar", () => {
  const tones = (mood) => {
    const p = player()
    p.mood("Sneak")
    p.render(3.5)
    const steady = player()
    steady.mood("Sneak")
    steady.render(3.5)
    p.mood(mood)
    const [a] = p.render(0.5)
    const [b] = steady.render(0.5)
    return a.findIndex((x, i) => Math.abs(x - b[i]) > 0.001) / RATE
  }
  assert.ok(tones("Alert") >= 0 && tones("Alert") < 0.03)
  assert.ok(tones("Caution") < 0)
})
