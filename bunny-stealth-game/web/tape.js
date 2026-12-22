// A tape is every call the page made into the game, as 32-bit words: an op, then its arguments.
// The game takes input from nowhere else, so the same calls into the same module replay a session.
const CALLS = [
  ["app_input", "fffffu"],
  ["app_frame", "f"],
  ["app_pointer", "ffu"],
  ["app_pause", ""],
  ["app_mission", "u"],
]
const RESTORE = 100
const NOTE = 101

export function recorder(blood, write) {
  const taped = { ...blood }
  CALLS.forEach(([name, shape], op) => {
    taped[name] = (app, ...args) => {
      const words = new DataView(new ArrayBuffer(4 + shape.length * 4))
      words.setUint32(0, op, true)
      for (let i = 0; i < shape.length; i++) {
        if (shape[i] === "f") words.setFloat32(4 + i * 4, args[i], true)
        else words.setUint32(4 + i * 4, args[i], true)
      }
      write(new Uint8Array(words.buffer))
      return blood[name](app, ...args)
    }
  })
  taped.app_restore = (app, at, count) => {
    write(block(RESTORE, new Uint8Array(blood.memory.buffer, at, count * 4)))
    return blood.app_restore(app, at, count)
  }
  return { blood: taped, note: (text) => write(block(NOTE, new TextEncoder().encode(text))) }
}

function block(op, bytes) {
  const out = new Uint8Array(8 + Math.ceil(bytes.length / 4) * 4)
  new DataView(out.buffer).setUint32(0, op, true)
  new DataView(out.buffer).setUint32(4, bytes.length, true)
  out.set(bytes, 8)
  return out
}

/// Plays a tape into a freshly booted game, stopping after each call. A session cut off mid-write
/// ends at its last whole call.
export function* replay(tape, { blood, app }) {
  const words = new DataView(tape.buffer, tape.byteOffset, tape.byteLength)
  let at = 0
  while (at + 4 <= words.byteLength) {
    const op = words.getUint32(at, true)
    at += 4
    if (op === RESTORE || op === NOTE) {
      if (at + 4 > words.byteLength) return
      const size = words.getUint32(at, true)
      at += 4
      if (at + size > words.byteLength) return
      const bytes = tape.slice(at, at + size)
      at += Math.ceil(size / 4) * 4
      if (op === NOTE) {
        yield { name: "note", text: new TextDecoder().decode(bytes) }
      } else {
        const saved = blood.blood_alloc(size, 16) >>> 0
        new Uint8Array(blood.memory.buffer, saved, size).set(bytes)
        blood.app_restore(app, saved, size / 4)
      }
      continue
    }
    if (!CALLS[op]) throw new Error(`unknown op ${op} at byte ${at - 4}`)
    const [name, shape] = CALLS[op]
    if (at + shape.length * 4 > words.byteLength) return
    const args = [...shape].map((kind, i) => (kind === "f" ? words.getFloat32(at + i * 4, true) : words.getUint32(at + i * 4, true)))
    at += shape.length * 4
    blood[name](app, ...args)
    yield { name, args }
  }
}
