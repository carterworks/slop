import { W } from "../web/blood.js"
import { open, save } from "./shot.mjs"

const web = new URL("../web/", import.meta.url).pathname
const game = open()

// The one moment when the title is all there and nothing else has faded in.
const TITLE_ALONE = 95
for (let i = 0; i < TITLE_ALONE; i++) {
  game.blood.app_input(game.app, 0, 0, 0, 0, 0, 0)
  game.blood.app_frame(game.app, 1 / 60)
}
picture("card.png", { x: 0, y: 9, w: 480, h: 252 }, 1200, 630)

const bunny = game.shelf().findIndex((item) => item.name === "bunny")
game.blood.app_view(game.app, bunny, 0, 0.3, 0.35, 0.05, 0.9, 1.0, 0)
const face = { x: 165, y: 75, w: 190, h: 190 }
picture("icon-96.png", face, 96, 96)
picture("icon-180.png", face, 180, 180)

function picture(name, from, w, h) {
  save(web + name, resize(game.pixels(), from, w, h), w, h)
}

// Averages whatever each new pixel covers, so uneven scales keep every texel the same size.
function resize(pixels, from, w, h) {
  const out = new Uint8Array(w * h * 4)
  const [sx, sy] = [from.w / w, from.h / h]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [x0, y0] = [from.x + x * sx, from.y + y * sy]
      const sum = [0, 0, 0]
      for (let v = Math.floor(y0); v < y0 + sy; v++)
        for (let u = Math.floor(x0); u < x0 + sx; u++) {
          const cover = (Math.min(u + 1, x0 + sx) - Math.max(u, x0)) * (Math.min(v + 1, y0 + sy) - Math.max(v, y0))
          for (let c = 0; c < 3; c++) sum[c] += pixels[(v * W + u) * 4 + c] * cover
        }
      for (let c = 0; c < 3; c++) out[(y * w + x) * 4 + c] = Math.round(sum[c] / (sx * sy))
    }
  return out
}
