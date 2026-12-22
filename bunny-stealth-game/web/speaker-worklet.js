const ROOM = 2048

class Speaker extends AudioWorkletProcessor {
  constructor({ processorOptions: { bytes, seed } }) {
    super()
    const blood = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports
    blood.__wasm_call_ctors?.()
    const size = blood.snd_size()
    const state = blood.blood_alloc(size, 16) >>> 0
    new Uint8Array(blood.memory.buffer, state, size).fill(0)
    blood.snd_init(state, sampleRate)
    blood.snd_seed(state, seed)
    this.blood = blood
    this.state = state
    this.left = blood.blood_alloc(ROOM * 4, 16) >>> 0
    this.right = blood.blood_alloc(ROOM * 4, 16) >>> 0
    this.port.onmessage = ({ data: [kind, ...how] }) => blood[`snd_${kind}`](state, ...how)
  }

  process(_, [[left, right]]) {
    const { blood, state } = this
    const frames = left.length
    blood.snd_render(state, this.left, frames, this.right, frames)
    left.set(new Float32Array(blood.memory.buffer, this.left, frames))
    right.set(new Float32Array(blood.memory.buffer, this.right, frames))
    return true
  }
}

registerProcessor("speaker", Speaker)
