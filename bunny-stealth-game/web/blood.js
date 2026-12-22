export const W = 480
export const H = 270

/// `watch` may stand between the page and the game: it gets the exports and the module's bytes.
export async function load(url = "bunny.wasm", watch = (blood) => blood) {
  const bytes = typeof url === "string" ? await (await fetch(url)).arrayBuffer() : url
  const { instance } = await WebAssembly.instantiate(bytes, {})
  return boot(await watch(instance.exports, bytes))
}

export function boot(blood) {
  blood.__wasm_call_ctors?.()
  const size = blood.app_size()
  const app = blood.blood_alloc(size, 16) >>> 0
  new Uint8Array(blood.memory.buffer, app, size).fill(0)
  blood.app_init(app)
  const pixels = () => new Uint8ClampedArray(blood.memory.buffer, app, W * H * 4)
  return { blood, app, pixels, shelf: () => shelf(blood) }
}

function shelf(blood) {
  const room = 1024
  const at = blood.blood_alloc(room, 1) >>> 0
  const items = []
  for (let n; (n = blood.app_shelf(items.length, at, room)); ) {
    const [name, ...anims] = new TextDecoder().decode(new Uint8Array(blood.memory.buffer, at, n)).split("|")
    items.push({ name, anims })
  }
  blood.blood_free(at, room)
  return items
}

export function screen(canvas) {
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true })
  return (pixels) => ctx.putImageData(new ImageData(pixels, W, H), 0, 0)
}
