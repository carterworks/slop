const STALE_MS = 600

/**
 * Runs the synth in an audio worklet. Call `resume()` from the first key press or click; until then
 * the mood is remembered and cues older than a moment are dropped.
 */
export async function speaker(wasm = new URL("bunny.wasm", import.meta.url)) {
  const bytes = typeof wasm === "string" || wasm instanceof URL ? await (await fetch(wasm)).arrayBuffer() : wasm
  const context = new AudioContext({ sampleRate: 44100, latencyHint: "interactive" })
  await context.audioWorklet.addModule(new URL("speaker-worklet.js", import.meta.url))
  // Safari can't hand a compiled module to a worklet, so it gets the bytes.
  const synth = new AudioWorkletNode(context, "speaker", {
    numberOfInputs: 0,
    outputChannelCount: [2],
    processorOptions: { bytes, seed: crypto.getRandomValues(new Uint32Array(1))[0] },
  })
  const master = new GainNode(context)
  synth.connect(master).connect(context.destination)

  let early = []
  let playing = { id: -1, tension: 0 }
  context.addEventListener("statechange", () => {
    if (context.state !== "running") return
    for (const { at, message } of early) if (performance.now() - at < STALE_MS) synth.port.postMessage(message)
    early = []
  })

  return {
    resume: () => context.resume(),
    cue(id, gain = 1, pan = 0, pitch = 1) {
      const message = ["cue", id, gain, pan, pitch]
      if (context.state === "running") return synth.port.postMessage(message)
      const now = performance.now()
      early = early.filter(({ at }) => now - at < STALE_MS)
      early.push({ at: now, message })
    },
    mood(id, tension = 0) {
      if (id === playing.id && Math.abs(tension - playing.tension) < 0.02) return
      playing = { id, tension }
      synth.port.postMessage(["mood", id, tension])
    },
    volume: (v) => master.gain.setTargetAtTime(v, context.currentTime, 0.02),
  }
}
