const PLAY = 2, PAUSE = 3
const PALE = "rgb(220 236 216)", SOFT = "rgb(152 168 144)", FAINT = "rgb(88 104 96)", INK = "rgb(8 10 12)", GOLD = "rgb(255 216 80)"
const REACH = 48
const SWIPE = 32
/// How far outside a button a thumb may land and still press it.
const SLOP = 10
const ACTS = ["ACT", "PICK", "PLACE", "TAKE"]
const TAKE = 3, SANDWICH = 5, LAVENDER = 6

const ICONS = {
  leap: `
    .....##.....
    ....####....
    ...######...
    ..###..###..
    .###....###.
    ###......###
    ##...##...##
    ....####....
    ...######...
    ..###..###..
    .###....###.
    ###......###
    ##........##`,
  sneak: `
    ......##........
    .....####.##....
    ..##.####.####..
    .####.##..####..
    .####......##...
    ..##..###.......
    .....#####..##..
    ...########.###.
    ..#########.###.
    ..#########.##..
    ..########......
    ...######.......
    ....###.........`,
  act: `
    ......##........
    ...##.##.##.....
    ...##.##.##.....
    ...##.##.##.##..
    ...##.##.##.##..
    ...###########..
    ##.###########..
    ###.##########..
    .#############..
    ..############..
    ...##########...
    ....########....
    ....########....`,
  pause: `
    ###..###
    ###..###
    ###..###
    ###..###
    ###..###
    ###..###
    ###..###
    ###..###`,
  left: `
    ...#........
    ..##........
    .########...
    #########...
    .########...
    ..##...###..
    ...#....##..
    ........##..
    .......###..
    ...######...
    ...#####....`,
}
const rows = (name) => ICONS[name].trim().split(/\s+/)
const mirrored = (lines) => lines.map((line) => [...line].reverse().join(""))
const SHAPES = {
  leap: rows("leap"), sneak: rows("sneak"), act: rows("act"), pause: rows("pause"),
  left: rows("left"), right: mirrored(rows("left")),
}

const clamp = (x, low, high) => Math.min(Math.max(x, low), high)

/// The on-screen gamepad: `el` holds what it draws, and `game` is the picture it sits below or over.
/// `buttons` gives the input bits of each button. `press` is told of each press, `tap` of touches
/// meant for a menu, and `touched` of every touch.
export function touchPad(el, game, { blood, app, buttons, press, tap, touched }) {
  const held = new Map()
  const icons = loadIcons(blood, app)
  const parts = Object.fromEntries(Object.keys(buttons).map((name) => [name, { canvas: el.appendChild(document.createElement("canvas")), look: "" }]))
  const base = el.appendChild(document.createElement("canvas"))
  const knob = el.appendChild(document.createElement("canvas"))
  let scene = 0
  let over = false
  let spots = {}
  let home = { x: 0, y: 0 }
  let size = 1
  let dots = 1

  function place() {
    const [W, H] = [innerWidth, innerHeight]
    const inset = getComputedStyle(el)
    const [top, right, bottom, left] = [inset.paddingTop, inset.paddingRight, inset.paddingBottom, inset.paddingLeft].map(parseFloat)
    over = W > H
    dots = Math.min(devicePixelRatio, 3)
    const s = size = over ? clamp(H / 390, 0.7, 1.25) : clamp(Math.min(W / 390, (H - bottom - game.getBoundingClientRect().bottom) / 300), 0.7, 1.25)
    const row = over ? top + 30 * s : H - Math.max(bottom, 10) - 24 * s
    const leap = over ? { x: W - Math.max(right, 12) - 59 * s, y: H - 90 * s, w: 92 * s } : { x: W - right - 76 * s, y: row - 86 * s, w: 102 * s }
    const round = (degrees) => {
      const [far, a] = [(over ? 114 : 122) * s, (degrees * Math.PI) / 180]
      const w = (over ? 68 : 74) * s
      return { x: leap.x + Math.cos(a) * far, y: leap.y + Math.sin(a) * far, w, h: w }
    }
    const small = (across) => ({ x: W / 2 + across * 62 * s, y: row, w: 48 * s, h: 38 * s, small: true })
    spots = {
      leap: { ...leap, h: leap.w }, sneak: round(182), act: round(227), puff: round(272),
      left: small(-1), pause: small(0), right: small(1),
    }
    home = over ? { x: Math.max(left, 12) + 71 * s, y: H - 114 * s } : { x: left + 86 * s, y: leap.y - 14 * s }
    for (const part of Object.values(parts)) part.look = ""
    drawStick()
  }

  function drawStick() {
    const edge = unit(2)
    const ring = pen(base, 108 * size, 108 * size)
    panel(ring, 0, 0, ring.w, ring.h, 99, edge, SOFT, 0.55)
    panel(ring, edge, edge, ring.w - 2 * edge, ring.h - 2 * edge, 99, edge, "rgb(16 22 24)", over ? 0.62 : 1)
    const nub = pen(knob, 50 * size, 50 * size)
    panel(nub, 0, 0, nub.w, nub.h, 99, edge, INK, 1)
    panel(nub, edge, edge, nub.w - 2 * edge, nub.h - 2 * edge, 99, edge, PALE, 1)
    panel(nub, 4 * edge, 4 * edge, nub.w - 8 * edge, nub.h - 8 * edge, 99, edge, "rgb(195 209 192)", 1)
  }

  const unit = (n) => Math.max(1, Math.round(n * size * dots))
  function pen(canvas, w, h) {
    canvas.width = Math.round(w * dots)
    canvas.height = Math.round(h * dots)
    canvas.style.cssText = `position:absolute;left:0;top:0;width:${canvas.width / dots}px;height:${canvas.height / dots}px`
    const g = canvas.getContext("2d")
    g.imageSmoothingEnabled = false
    return Object.assign(g, { w: canvas.width, h: canvas.height })
  }
  const move = (canvas, x, y) => {
    canvas.style.transform = `translate(${Math.round((x - canvas.width / dots / 2) * dots) / dots}px,${Math.round((y - canvas.height / dots / 2) * dots) / dots}px)`
  }

  function text(g, words, y, u) {
    let x = Math.round((g.w - (words.length * 6 - 1) * u) / 2)
    for (const c of words) {
      for (let column = 0; column < 5; column++) {
        const bits = blood.app_glyph(c.charCodeAt(0), column)
        for (let row = 0; row < 7; row++) if ((bits >> row) & 1) g.fillRect(x + column * u, y + row * u, u, u)
      }
      x += 6 * u
    }
  }

  function shape(g, lines, y, u) {
    const x = Math.round((g.w - lines[0].length * u) / 2)
    lines.forEach((line, row) => [...line].forEach((c, column) => { if (c === "#") g.fillRect(x + column * u, y + row * u, u, u) }))
  }

  /// `icon` is a name in `SHAPES`, or the number of one of the game's own pictures.
  function drawButton(name, { icon, label, on, off, wind }) {
    const spot = spots[name]
    const part = parts[name]
    const look = [icon, label, on, off, wind].join()
    if (part.look === look) return
    part.look = look
    const rim = 8 * size
    const g = pen(part.canvas, spot.w + rim * 2, spot.h + rim * 2)
    move(part.canvas, spot.x, spot.y)
    const edge = unit(2)
    const at = Math.round(rim * dots)
    const [w, h] = [g.w - at * 2, g.h - at * 2]
    const corner = spot.small ? 5 : 99
    panel(g, at, at, w, h, corner, edge, on ? "#fff" : off ? FAINT : SOFT, on || !over ? 1 : 0.75)
    if (on) panel(g, at + edge, at + edge, w - 2 * edge, h - 2 * edge, corner - 1, edge, PALE, 1)
    else {
      hollow(g, at + edge, at + edge, w - 2 * edge, h - 2 * edge, corner - 1, edge)
      panel(g, at + edge, at + edge, w - 2 * edge, h - 2 * edge, corner - 1, edge, "rgb(16 22 24)", over ? 0.72 : 1)
    }
    g.fillStyle = on ? INK : off ? FAINT : PALE
    const big = name === "leap"
    const letters = unit(label?.length > 4 ? 1.25 : 1.5)
    const u = unit(big ? 2.6 : spot.small ? 1.8 : 1.7)
    const tall = typeof icon === "number" ? 16 * u : SHAPES[icon].length * u
    const gap = unit(big ? 5 : 3)
    const y = Math.round((g.h - tall - (label ? gap + 7 * letters : 0)) / 2)
    if (typeof icon === "number") {
      g.globalAlpha = off ? 0.3 : 1
      g.drawImage(icons[icon], Math.round((g.w - 18 * u) / 2), y - u, 18 * u, 18 * u)
      g.globalAlpha = 1
    } else shape(g, SHAPES[icon], y, u)
    if (label) text(g, label, y + tall + gap, letters)
    if (wind) {
      const thick = 4 * size * dots
      for (const [color, to] of [["rgb(8 10 12 / 0.6)", 1], [GOLD, wind]]) {
        g.strokeStyle = color
        g.lineWidth = thick
        g.beginPath()
        g.arc(g.w / 2, g.h / 2, g.w / 2 - thick / 2, -Math.PI / 2, (to * 2 - 0.5) * Math.PI)
        g.stroke()
      }
    }
  }

  const inPicture = (e) => {
    const box = game.getBoundingClientRect()
    return e.clientY >= box.top && e.clientY <= box.bottom && e.clientX >= box.left && e.clientX <= box.right
  }

  function under(e) {
    let best = null
    let least = SLOP
    for (const [name, spot] of Object.entries(spots)) {
      const [dx, dy] = [Math.abs(e.clientX - spot.x), Math.abs(e.clientY - spot.y)]
      const far = spot.small ? Math.max(dx - spot.w / 2, dy - spot.h / 2) : Math.hypot(dx, dy) - spot.w / 2
      if (far < least) [best, least] = [name, far]
    }
    return best
  }

  const typing = (e) => e.target.closest?.("textarea")
  addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || typing(e)) return
    touched()
    if (scene !== PLAY && (over || el.hidden || inPicture(e))) return tap(e)
    if (el.hidden) return
    const name = under(e)
    if (name) {
      held.set(e.pointerId, { name })
      if (scene === PLAY || scene === PAUSE || name !== "pause") press(buttons[name])
    } else if (e.clientX < innerWidth / 2 && (over || !inPicture(e))) {
      if (![...held.values()].some((touch) => touch.stick)) held.set(e.pointerId, { stick: true, x: e.clientX, y: e.clientY, dx: 0, dy: 0 })
    } else if (scene === PLAY) held.set(e.pointerId, { swipe: true, x: e.clientX, y: e.clientY })
  })
  addEventListener("pointermove", (e) => {
    const touch = held.get(e.pointerId)
    if (!touch || touch.name) return
    const [dx, dy] = [e.clientX - touch.x, e.clientY - touch.y]
    if (touch.swipe) {
      if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(dy)) return
      held.delete(e.pointerId)
      return press(dx < 0 ? buttons.left : buttons.right)
    }
    const reach = Math.max(REACH * size, Math.hypot(dx, dy))
    touch.dx = dx / reach
    touch.dy = dy / reach
  })
  const lift = (e) => {
    if (e.pointerType !== "touch") return
    held.delete(e.pointerId)
    if (e.type === "pointerup" && !typing(e)) touched()
  }
  addEventListener("pointerup", lift)
  addEventListener("pointercancel", lift)
  // Safari zooms, selects and opens its magnifier without this.
  addEventListener("touchstart", (e) => { if (!typing(e)) e.preventDefault() }, { passive: false })

  let stale = true
  new ResizeObserver(() => { stale = true }).observe(game)
  addEventListener("resize", () => { stale = true })

  return {
    over: () => over,
    release: () => held.clear(),
    held: () => [...held.values()].reduce((bits, touch) => bits | (touch.name ? buttons[touch.name] : 0), 0),
    stick() {
      const touch = [...held.values()].find((touch) => touch.stick)
      return touch ? [touch.dx, touch.dy] : [0, 0]
    },
    /// `status` is what the game's `app_buttons` fills in.
    draw(active, now, status) {
      scene = now
      if (stale) {
        stale = false
        held.clear()
        place()
      }
      const show = active && (scene === PLAY || !over)
      if (!show) held.clear()
      el.hidden = !show
      if (!show) return
      const [offer, color, pouches, sneaking, charge] = status
      const down = new Set([...held.values()].map((touch) => touch.name))
      const menu = scene !== PLAY
      const wind = menu ? 0 : Math.ceil(charge * 24) / 24
      drawButton("leap", { icon: "leap", label: menu ? "OK" : "LEAP", on: down.has("leap") || wind > 0, wind })
      drawButton("sneak", { icon: "sneak", label: menu ? "BACK" : "SNEAK", on: down.has("sneak") || !menu && sneaking > 0 })
      if (menu || !offer) drawButton("act", { icon: "act", label: "ACT", off: true })
      else drawButton("act", { icon: offer === TAKE ? SANDWICH : color, label: ACTS[offer], on: true })
      drawButton("puff", { icon: LAVENDER, label: `x${pouches}`, on: !menu && pouches > 0 && down.has("puff"), off: menu || !pouches })
      for (const name of ["left", "right"]) drawButton(name, { icon: name, on: !menu && down.has(name), off: menu })
      drawButton("pause", { icon: "pause", on: down.has("pause"), off: menu && scene !== PAUSE })

      const touch = [...held.values()].find((touch) => touch.stick)
      const at = touch ?? { ...home, dx: 0, dy: 0 }
      move(base, at.x, at.y)
      move(knob, at.x + at.dx * REACH * size, at.y + at.dy * REACH * size)
      base.style.opacity = knob.style.opacity = touch ? 1 : 0.45
    },
  }
}

function inset(row, h, r) {
  const fromEnd = Math.min(row, h - 1 - row)
  if (fromEnd >= r) return 0
  const d = r - fromEnd - 0.5
  return r - Math.round(Math.sqrt(r * r - d * d))
}

/// Fills a box whose corners step in squares of `u`, as the game's own panels do.
function spans(x, y, w, h, corner, u, each) {
  const count = Math.round(h / u)
  const r = Math.min(corner, Math.floor(count / 2))
  for (let row = 0; row < count; row++) {
    const top = Math.round((row * h) / count)
    const side = inset(row, count, r) * u
    each(x + side, y + top, w - side * 2, Math.round(((row + 1) * h) / count) - top)
  }
}
function panel(g, x, y, w, h, corner, u, color, alpha) {
  g.fillStyle = color
  g.globalAlpha = alpha
  spans(x, y, w, h, corner, u, (...box) => g.fillRect(...box))
  g.globalAlpha = 1
}
const hollow = (g, x, y, w, h, corner, u) => spans(x, y, w, h, corner, u, (...box) => g.clearRect(...box))

function loadIcons(blood, app) {
  const at = blood.blood_alloc(18 * 18 * 4, 16) >>> 0
  const icons = [0, 1, 2, 3, 4, SANDWICH, LAVENDER].map((n) => {
    blood.app_icon(app, n, at, 18 * 18)
    const canvas = Object.assign(document.createElement("canvas"), { width: 18, height: 18 })
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(blood.memory.buffer, at, 18 * 18 * 4).slice(), 18, 18), 0, 0)
    return canvas
  })
  blood.blood_free(at, 18 * 18 * 4)
  return icons
}
