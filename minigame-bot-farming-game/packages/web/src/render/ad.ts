import type { AdView } from "@farm/sim"
import { adCopy, type AdCopy } from "./ad-copy.ts"
import type { AdRenderer, RenderOptions } from "./types.ts"

const SPONSORED = "Sponsored"
const STAR = "★"

/** Gradients are context-bound, so they are cached per canvas rather than rebuilt every frame. */
const gradients = new WeakMap<CanvasRenderingContext2D, { key: string; bg: CanvasGradient; glow: CanvasGradient }>()

function backgrounds(ctx: CanvasRenderingContext2D, copy: AdCopy, w: number, h: number) {
  const key = `${copy.brand}:${Math.round(w)}x${Math.round(h)}`
  const cached = gradients.get(ctx)
  if (cached?.key === key) return cached
  const bg = ctx.createLinearGradient(0, 0, w, h)
  bg.addColorStop(0, copy.palette[2])
  bg.addColorStop(0.55, shade(copy.palette[2], copy.palette[0], 0.25))
  bg.addColorStop(1, shade(copy.palette[2], copy.palette[1], 0.35))
  const glow = ctx.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.42, Math.max(w, h) * 0.62)
  glow.addColorStop(0, withAlpha(copy.palette[0], 0.55))
  glow.addColorStop(1, withAlpha(copy.palette[0], 0))
  const entry = { key, bg, glow }
  gradients.set(ctx, entry)
  return entry
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function shade(from: string, to: string, amount: number): string {
  const a = hexToRgb(from)
  const b = hexToRgb(to)
  const mix = (index: number) => Math.round(a[index]! + (b[index]! - a[index]!) * amount)
  return `rgb(${mix(0)},${mix(1)},${mix(2)})`
}

function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r},${g},${b},${alpha})`
}

function noise(seed: number, index: number): number {
  const value = Math.sin(seed * 0.0001 + index * 12.9898) * 43758.5453
  return value - Math.floor(value)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let cut = text.length
  while (cut > 4 && ctx.measureText(`${text.slice(0, cut)}…`).width > maxWidth) cut--
  return `${text.slice(0, cut)}…`
}

function drawProduct(
  ctx: CanvasRenderingContext2D,
  copy: AdCopy,
  x: number,
  y: number,
  size: number,
  time: number,
): void {
  const { palette } = copy
  ctx.save()
  ctx.translate(x, y)
  const wobble = Math.sin(time * 1.4 + copy.palette[0].length) * size * 0.02
  ctx.rotate(wobble * 0.35)

  ctx.fillStyle = withAlpha("#000000", 0.22)
  ctx.beginPath()
  ctx.ellipse(0, size * 0.52, size * 0.36, size * 0.07, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = palette[0]
  ctx.strokeStyle = withAlpha("#ffffff", 0.5)
  ctx.lineWidth = Math.max(1, size * 0.012)

  switch (copy.product) {
    case "bottle":
      roundRect(ctx, -size * 0.17, -size * 0.4, size * 0.34, size * 0.8, size * 0.12)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = withAlpha("#ffffff", 0.75)
      ctx.fillRect(-size * 0.09, -size * 0.52, size * 0.18, size * 0.14)
      break
    case "phone":
      roundRect(ctx, -size * 0.22, -size * 0.42, size * 0.44, size * 0.84, size * 0.09)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = copy.palette[2]
      roundRect(ctx, -size * 0.17, -size * 0.34, size * 0.34, size * 0.64, size * 0.04)
      ctx.fill()
      break
    case "pill":
      ctx.rotate(-0.55)
      roundRect(ctx, -size * 0.32, -size * 0.13, size * 0.64, size * 0.26, size * 0.13)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = withAlpha("#ffffff", 0.5)
      ctx.fillRect(0, -size * 0.13, size * 0.05, size * 0.26)
      break
    case "orb":
      ctx.beginPath()
      ctx.arc(0, 0, size * 0.34, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = withAlpha("#ffffff", 0.55)
      ctx.beginPath()
      ctx.arc(-size * 0.1, -size * 0.12, size * 0.1, 0, Math.PI * 2)
      ctx.fill()
      break
    case "can":
      roundRect(ctx, -size * 0.18, -size * 0.38, size * 0.36, size * 0.76, size * 0.06)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = withAlpha("#ffffff", 0.35)
      ctx.fillRect(-size * 0.18, -size * 0.06, size * 0.36, size * 0.2)
      break
    case "box":
    default:
      roundRect(ctx, -size * 0.3, -size * 0.3, size * 0.6, size * 0.6, size * 0.05)
      ctx.fill()
      ctx.stroke()
      ctx.strokeStyle = withAlpha("#ffffff", 0.35)
      ctx.beginPath()
      ctx.moveTo(0, -size * 0.3)
      ctx.lineTo(0, size * 0.3)
      ctx.moveTo(-size * 0.3, 0)
      ctx.lineTo(size * 0.3, 0)
      ctx.stroke()
      break
  }
  ctx.restore()
}

export const drawAd: AdRenderer = (ctx, ad: AdView, opts: RenderOptions) => {
  const w = opts.width
  const h = opts.height
  if (w <= 0 || h <= 0) return

  const copy = adCopy(ad.seed)
  const { bg, glow } = backgrounds(ctx, copy, w, h)
  const compact = opts.quality === "thumb" || h < 260
  const time = ad.elapsedTicks / 60

  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, w, h)

  for (let i = 0; i < (compact ? 3 : 6); i++) {
    const speed = 0.25 + noise(ad.seed, i) * 0.5
    const radius = w * (0.05 + noise(ad.seed, i + 10) * 0.13)
    const x = ((noise(ad.seed, i + 20) * 1.2 - 0.1 + time * speed * 0.04) % 1.2) * w
    const y = (noise(ad.seed, i + 30) * 1.1 - 0.05 + Math.sin(time * speed + i) * 0.02) * h
    ctx.fillStyle = withAlpha(i % 2 === 0 ? copy.palette[1] : copy.palette[0], compact ? 0.12 : 0.18)
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }

  const pad = Math.round(w * 0.07)
  const small = Math.max(9, Math.round(Math.min(w, h) * 0.032))
  const brandSize = Math.max(compact ? 17 : 24, Math.round(w * (copy.layout === 1 ? 0.16 : 0.13)))
  const taglineSize = Math.max(compact ? 11 : 13, Math.round(w * 0.062))
  const claimSize = Math.max(9, Math.round(w * 0.045))

  ctx.textBaseline = "top"

  // The phone notch owns the top centre strip; the close button owns the top right.
  const headerY = Math.max(pad, Math.round(h * 0.08))
  ctx.font = `600 ${small}px ui-sans-serif, system-ui, sans-serif`
  const sponsoredWidth = ctx.measureText(SPONSORED).width + small * 1.2
  ctx.fillStyle = withAlpha("#ffffff", 0.16)
  roundRect(ctx, pad, headerY, sponsoredWidth, small * 1.9, small)
  ctx.fill()
  ctx.fillStyle = withAlpha("#ffffff", 0.78)
  ctx.fillText(SPONSORED, pad + small * 0.6, headerY + small * 0.4)
  ctx.fillStyle = withAlpha("#ffffff", 0.85)
  ctx.fillText(`${copy.rating} ${STAR}`, pad + sponsoredWidth + small * 0.9, headerY + small * 0.4)
  ctx.textAlign = "left"

  const align = copy.layout === 1 ? "center" : "left"
  const textX = align === "center" ? w / 2 : pad
  ctx.textAlign = align
  const maxText = w - pad * 2

  ctx.font = `800 ${brandSize}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillStyle = "#ffffff"
  ctx.fillText(fitText(ctx, copy.brand, maxText), textX, h * 0.2)

  ctx.font = `600 ${taglineSize}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillStyle = copy.palette[1]
  ctx.fillText(fitText(ctx, copy.tagline, maxText), textX, h * 0.2 + brandSize * 1.18)

  const productY = copy.layout === 2 ? h * 0.58 : h * 0.46
  const productSize = Math.min(w * (copy.layout === 1 ? 0.42 : 0.5), h * 0.24)
  const productX = copy.layout === 2 ? w * (align === "center" ? 0.5 : 0.72) : w / 2
  ctx.textAlign = "left"
  drawProduct(ctx, copy, productX, productY, productSize, time)

  const claimY = copy.layout === 2 ? h * 0.735 : h * 0.64
  ctx.textAlign = align
  ctx.font = `500 ${claimSize}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillStyle = withAlpha("#ffffff", 0.82)
  ctx.fillText(fitText(ctx, copy.claim, maxText), textX, claimY)

  if (opts.quality === "thumb") {
    const ctaW = Math.min(w * 0.62, 210)
    const ctaH = Math.max(30, Math.round(h * 0.075))
    const ctaX = align === "center" ? (w - ctaW) / 2 : pad
    const ctaY = h - ctaH - Math.round(h * 0.12)
    ctx.fillStyle = copy.palette[1]
    roundRect(ctx, ctaX, ctaY, ctaW, ctaH, ctaH / 2)
    ctx.fill()
    ctx.fillStyle = "#101018"
    ctx.font = `700 ${Math.max(11, Math.round(ctaH * 0.38))}px ui-sans-serif, system-ui, sans-serif`
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(fitText(ctx, copy.cta, ctaW * 0.8), ctaX + ctaW / 2, ctaY + ctaH / 2 + 0.5)
  }

  const trackX = w * 0.12
  const trackY = h - Math.round(h * 0.055)
  const trackW = w * 0.76
  const trackH = Math.max(3, Math.round(h * 0.009))
  ctx.fillStyle = withAlpha("#ffffff", 0.2)
  roundRect(ctx, trackX, trackY, trackW, trackH, trackH / 2)
  ctx.fill()
  const progress = ad.durationTicks <= 0 ? 1 : Math.min(1, ad.elapsedTicks / ad.durationTicks)
  ctx.fillStyle = withAlpha("#ffffff", 0.9)
  roundRect(ctx, trackX, trackY, Math.max(trackH, trackW * progress), trackH, trackH / 2)
  ctx.fill()

  if (!compact) {
    ctx.textAlign = "center"
    ctx.textBaseline = "top"
    ctx.font = `500 ${Math.max(9, Math.round(w * 0.033))}px ui-sans-serif, system-ui, sans-serif`
    ctx.fillStyle = withAlpha("#ffffff", 0.55)
    ctx.fillText("This ad was served by a robot farm.", w / 2, h * 0.895)
  }
}
