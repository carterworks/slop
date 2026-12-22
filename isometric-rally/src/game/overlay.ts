import { mulberry32 } from '../core/rng';
import {
  PUFF_MAX_LIFE,
  PUFF_MIN_LIFE,
  advanceTrail,
  anchorTrailPuff,
  armTrail,
  createPuffPool,
  createTrail,
  puffCentre,
  type ProjectedPoint,
  type Puff,
  type PuffProjector,
  type Trail,
  type TrailWord,
} from './puffs';

/** Words are baked once into offscreen canvases and then blitted, never typeset live. */
export const SFX_WORDS = ['WHAM!', 'SKREEE!', 'VRRROOM!'] as const;
export type SfxWord = (typeof SFX_WORDS)[number];

/** One-shot lettering puffs for prop hits: no burst plate, and never over the car. */
export const HIT_WORDS = ['THWACK!', 'KRAK!'] as const;
export type HitWord = (typeof HIT_WORDS)[number];
export type PuffWord = TrailWord | HitWord;

const TRAIL_WORDS: readonly TrailWord[] = ['VRRROOM!', 'SKREEE!'];

interface Sprite {
  canvas: HTMLCanvasElement;
  /** CSS-pixel size the sprite is drawn at. */
  w: number;
  h: number;
}

interface Burst {
  word: SfxWord;
  variant: number;
  age: number;
  life: number;
  /** Sprite centre at spawn, already clear of the HUD band and the car. */
  x: number;
  y: number;
  scale: number;
  rot: number;
  driftX: number;
  driftY: number;
}

export interface BurstPlacement {
  x: number;
  y: number;
}

function clampBurstX(cx: number, halfW: number, cssW: number): number {
  if (halfW * 2 >= cssW) return cssW * 0.5;
  return Math.min(cssW - halfW, Math.max(halfW, cx));
}

function clampBurstY(cy: number, halfH: number, cssH: number, floor: number): number {
  const lo = floor + halfH;
  const hi = cssH - halfH;
  if (lo >= hi) return (lo + hi) * 0.5;
  return Math.min(hi, Math.max(lo, cy));
}

/**
 * Centre of a burst, CSS px. Above the car whenever the HUD band leaves room, otherwise
 * below it, then beside it: tumbling a word below the timer beats covering the timer.
 * `w`/`h` should be the largest the sprite will be drawn at, so the pop-in stays inside
 * the chosen spot.
 */
export function placeBurst(
  carX: number,
  carY: number,
  w: number,
  h: number,
  cssW: number,
  cssH: number,
  out: BurstPlacement,
): void {
  if (!(cssW > 0) || !(cssH > 0)) {
    out.x = carX;
    out.y = carY;
    return;
  }
  const short = Math.min(cssW, cssH);
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const gap = short * BURST_GAP;
  // Already include the gap: a burst that only just clears the band still reads as on it.
  const floor = short * HUD_BAND + gap;
  const x = clampBurstX(carX, halfW, cssW);

  const above = carY - BURST_CAR_H * 0.5 - gap - halfH;
  if (above - halfH >= floor) {
    out.x = x;
    out.y = above;
    return;
  }

  const below = carY + BURST_CAR_H * 0.5 + gap + halfH;
  if (below - halfH >= floor && below + halfH <= cssH) {
    out.x = x;
    out.y = below;
    return;
  }

  const besideY = clampBurstY(carY, halfH, cssH, floor);
  const right = carX + BURST_CAR_W * 0.5 + gap + halfW;
  const left = carX - BURST_CAR_W * 0.5 - gap - halfW;
  const rightFits = right + halfW <= cssW;
  const leftFits = left - halfW >= 0;
  if (rightFits || leftFits) {
    const rightMargin = cssW - (right + halfW);
    const leftMargin = left - halfW;
    out.x = rightFits && (!leftFits || rightMargin >= leftMargin) ? right : left;
    out.y = besideY;
    return;
  }

  // Nothing fits cleanly (a burst wider than half the screen in a corner): stay on screen
  // under the band rather than off the edge.
  out.x = x;
  out.y = clampBurstY(below, halfH, cssH, floor);
}

const MAX_BURSTS = 4;
const WORD_COOLDOWN = 1.8;
const INK = '#14100a';
const PAPER = '#fdf6e3';
const BURST_FILL = '#f1db00';
/** Top band of the short side the race HUD owns: timer, minimap and MAP. */
const HUD_BAND = 0.16;
/** The hero's on-screen footprint, CSS px: a burst must never cover it. */
const BURST_CAR_W = 120;
const BURST_CAR_H = 80;
/** Pop-in scale: the burst starts 20% over its settled size. */
const BURST_POP = 1.2;
/** Breathing room between a burst's rect and the band or the car, in short-side fractions. */
const BURST_GAP = 0.012;
/** Reference font size in CSS px; every sprite is built at this scale and then scaled. */
const FONT = 54;
/** Puff width as a fraction of the short screen side: about the car's on-screen length. */
const PUFF_WIDTH = 0.12;
/**
 * Speed lines are a top-speed cue, so they only start at 75% of the road top speed;
 * they reach the 10-line cap by the limiter.
 */
const SPEED_LINES_MIN = 0.75;
const SPEED_LINES_SPAN = 40;

function speedLineCount(speedFrac: number): number {
  if (speedFrac < SPEED_LINES_MIN) return 0;
  return Math.min(10, Math.floor((speedFrac - SPEED_LINES_MIN) * SPEED_LINES_SPAN));
}

function fontStack(px: number): string {
  return `900 ${px}px "Arial Black", Impact, "Helvetica Neue", Arial, sans-serif`;
}

function starPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  points: number,
  jitter: () => number,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const j = (i % 2 === 0 ? 1.0 : 0.56) * (0.84 + jitter() * 0.32);
    const x = cx + Math.cos(a) * rx * j;
    const y = cy + Math.sin(a) * ry * j;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.28, y - r * 0.28);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x + r * 0.28, y + r * 0.28);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r * 0.28, y + r * 0.28);
  ctx.lineTo(x - r, y);
  ctx.lineTo(x - r * 0.28, y - r * 0.28);
  ctx.closePath();
  ctx.fill();
}

function bakeBurst(word: SfxWord, variant: number, scale: number): Sprite {
  const rng = mulberry32(0x5f8 + word.length * 977 + variant * 7919);
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = fontStack(FONT);
  const textW = measure.measureText(word).width;
  const textH = FONT * 1.02;
  const w = Math.ceil(textW * 1.18 + FONT * 0.7);
  const h = Math.ceil(textH * 2.0);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const cx = w / 2;
  const cy = h * 0.54;
  const rot = (variant === 0 ? -1 : 1) * (0.02 + rng() * 0.03);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.translate(-cx, -cy);

  // A black offset plate behind the burst: misregistration, not a drop shadow.
  ctx.save();
  ctx.translate(2.5, 3);
  starPath(ctx, cx, cy, w * 0.46, h * 0.46, 13, mulberry32(0xb3 + variant));
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.restore();

  starPath(ctx, cx, cy, w * 0.46, h * 0.46, 13, mulberry32(0xb3 + variant));
  ctx.fillStyle = BURST_FILL;
  ctx.fill();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.fillStyle = INK;
  sparkle(ctx, w * 0.12, h * 0.24, 6);
  sparkle(ctx, w * 0.9, h * 0.32, 4.5);

  // Hand-lettering: each glyph is drawn as its own shape, with an outside ink weight,
  // uneven baseline and a slight per-letter rotation. No font files, no smooth vector.
  lettering(ctx, word, w, cy, rng, FONT * 0.17);
  ctx.restore();
  return { canvas, w, h };
}

function lettering(
  ctx: CanvasRenderingContext2D,
  word: string,
  w: number,
  cy: number,
  rng: () => number,
  weight: number,
): void {
  ctx.font = fontStack(FONT);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineWidth = weight;
  ctx.strokeStyle = INK;
  ctx.fillStyle = PAPER;
  const textW = ctx.measureText(word).width;
  let x = (w - textW) / 2;
  for (const ch of word) {
    const cw = ctx.measureText(ch).width;
    const jx = (rng() - 0.5) * 3.2;
    const jy = (rng() - 0.5) * 4.6;
    const ja = (rng() - 0.5) * 0.09;
    ctx.save();
    ctx.translate(x + cw / 2 + jx, cy + jy);
    ctx.rotate(ja);
    ctx.strokeText(ch, -cw / 2, 0);
    ctx.fillText(ch, -cw / 2, 0);
    ctx.restore();
    x += cw * (0.96 + rng() * 0.07);
  }
}

/** Lettering only: the trail and hit words have no burst plate behind them. */
function bakePuff(word: PuffWord, variant: number, scale: number): Sprite {
  const rng = mulberry32(0x51f0 + word.length * 613 + variant * 4021);
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = fontStack(FONT);
  const textW = measure.measureText(word).width;
  const w = Math.ceil(textW + FONT * 0.7);
  const h = Math.ceil(FONT * 1.9);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  lettering(ctx, word, w, h / 2, rng, FONT * 0.24);
  return { canvas, w, h };
}

export type OverlayLayer = (cssW: number, cssH: number, dpr: number, now: number) => boolean;

export interface Overlay {
  resize(cssW: number, cssH: number, dpr: number): void;
  /**
   * `car` and `ahead` are NDC positions of the car and a point a few metres in front of
   * it; `exhaust` is the rear bumper in world metres, where the trail puffs spawn and
   * which they re-project every frame. `speedFrac` is speed / top speed.
   */
  update(
    dt: number,
    carNdcX: number,
    carNdcY: number,
    aheadNdcX: number,
    aheadNdcY: number,
    exhaustX: number,
    exhaustY: number,
    exhaustZ: number,
    speedFrac: number,
  ): void;
  /**
   * Repaints the last frame at dt 0, ignoring the "nothing to draw" early-out. A resize
   * clears the canvas, and while the game is paused nothing calls `update`, so the race
   * layer (timer, STAGE tab) would otherwise stay blank.
   */
  redraw(): void;
  fire(word: SfxWord, strength: number, ndcX: number, ndcY: number): void;
  /**
   * A one-shot lettering-only word (a prop hit) at an NDC point, drifting away from the
   * car like smoke. No burst plate; `juice` keeps it clear of the car's silhouette.
   */
  puff(word: HitWord, strength: number, ndcX: number, ndcY: number): void;
  /** Test/debug hook: skip the cooldown for a single shot. */
  force(word: SfxWord, strength: number, ndcX: number, ndcY: number): void;
  /**
   * Draws on top of the SFX pass every frame (the race HUD). The overlay clears the
   * canvas first, so the layer must repaint everything it wants visible. `now` is the
   * overlay's accumulated seconds.
   */
  setLayer(layer: OverlayLayer | null): void;
}

export function createOverlay(canvas: HTMLCanvasElement, project: PuffProjector): Overlay {
  const ctx = canvas.getContext('2d')!;
  let cssW = 1;
  let cssH = 1;
  let dpr = 1;
  let bakedScale = 0;
  let time = 0;
  let seedFrame = 0;
  let drewLastFrame = false;
  const sprites = new Map<string, Sprite[]>();
  const lastFired = new Map<SfxWord, number>();
  const bursts: Burst[] = [];
  for (let i = 0; i < MAX_BURSTS; i++) {
    bursts.push({
      word: 'WHAM!',
      variant: 0,
      age: 1,
      life: 1,
      x: 0,
      y: 0,
      scale: 1,
      rot: 0,
      driftX: 0,
      driftY: 0,
    });
  }
  const puffs = createPuffPool();
  const puffSpriteList = new Map<PuffWord, Sprite[]>();
  const vroom = { trail: createTrail(), strength: 0.6 };
  const skree = { trail: createTrail(), strength: 0.6 };
  let layer: OverlayLayer | null = null;
  const trailFor = (word: TrailWord): { trail: Trail; strength: number } =>
    word === 'VRRROOM!' ? vroom : skree;
  const puffRng = mulberry32(0x51f0);
  let behindX = 0;
  let behindY = 1;
  let carPxX = 0;
  let carPxY = 0;
  const puffPoint: ProjectedPoint = { x: 0, y: 0 };

  function ensureSprites(): void {
    const scale = Math.min(3, Math.max(1, dpr));
    if (Math.abs(scale - bakedScale) < 0.01) return;
    bakedScale = scale;
    sprites.clear();
    puffSpriteList.clear();
  }

  function spriteFor(word: SfxWord, variant: number): Sprite {
    ensureSprites();
    let list = sprites.get(word);
    if (!list) {
      list = [bakeBurst(word, 0, bakedScale), bakeBurst(word, 1, bakedScale)];
      sprites.set(word, list);
    }
    return list[variant % 2]!;
  }

  function puffSpriteFor(word: PuffWord, variant: number): Sprite {
    ensureSprites();
    let list = puffSpriteList.get(word);
    if (!list) {
      list = [bakePuff(word, 0, bakedScale), bakePuff(word, 1, bakedScale)];
      puffSpriteList.set(word, list);
    }
    return list[variant % 2]!;
  }

  const burstSpot: BurstPlacement = { x: 0, y: 0 };

  function spawnBurst(word: SfxWord, strength: number, x: number, y: number): void {
    let slot = bursts.find((b) => b.age >= b.life);
    if (!slot) {
      slot = bursts.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b));
    }
    const rng = mulberry32(0x9e37 + Math.round(time * 1000) + word.length);
    slot.word = word;
    slot.variant = rng() < 0.5 ? 0 : 1;
    slot.age = 0;
    slot.life = 0.55 + 0.15 * Math.min(1, strength);
    // Size against the short screen side so a phone burst is the same fraction of
    // the frame as the 900 px desktop design, not a 100 px block on a 390 px screen.
    const sizeRef = Math.max(0.35, Math.min(1.6, Math.min(cssW, cssH) / 900));
    slot.scale = (0.72 + 0.55 * Math.min(1.2, strength)) * (0.9 + rng() * 0.2) * sizeRef;
    slot.rot = (rng() - 0.5) * 0.16;
    slot.driftX = (rng() - 0.5) * 14;
    slot.driftY = -10 - rng() * 12;
    // Placed once, at the pop-in size, so the word never hops sides as it settles.
    const sprite = spriteFor(word, slot.variant);
    placeBurst(
      x,
      y,
      sprite.w * slot.scale * BURST_POP,
      sprite.h * slot.scale * BURST_POP,
      cssW,
      cssH,
      burstSpot,
    );
    slot.x = burstSpot.x;
    slot.y = burstSpot.y;
  }

  function takePuff(word: PuffWord, strength: number, widthFrac: number): Puff {
    const p = puffs.take();
    const short = Math.min(cssW, cssH);
    // The pool predates one-shot hit words; `word` is only ever a sprite key in here.
    p.word = word as TrailWord;
    p.variant = puffRng() < 0.5 ? 0 : 1;
    p.active = true;
    p.life = PUFF_MIN_LIFE + puffRng() * (PUFF_MAX_LIFE - PUFF_MIN_LIFE);
    p.size =
      short * widthFrac * (0.9 + puffRng() * 0.2) * (0.82 + 0.28 * Math.min(1, strength));
    p.anchored = false;
    p.offX = 0;
    p.offY = 0;
    return p;
  }

  function spawnTrailPuff(
    word: TrailWord,
    strength: number,
    wx: number,
    wy: number,
    wz: number,
  ): void {
    const p = takePuff(word, strength, PUFF_WIDTH);
    const short = Math.min(cssW, cssH);
    // Most of the word sits behind the bumper so the puff never covers the car. Fixed at
    // spawn: the world anchor already trails along the road, so nothing here needs to
    // chase the car's current screen direction.
    const clearance = p.size * 0.9;
    p.x = 0;
    p.y = 0;
    anchorTrailPuff(
      p,
      wx,
      wy,
      wz,
      behindX * clearance + (puffRng() - 0.5) * short * 0.02,
      behindY * clearance + (puffRng() - 0.5) * short * 0.02,
    );
    p.driftX = (puffRng() - 0.5) * short * 0.03;
    p.driftY = -short * (0.04 + puffRng() * 0.04);
    p.rot = (puffRng() - 0.5) * 0.22;
    p.spin = (puffRng() - 0.5) * 0.3;
  }

  function spawnHitPuff(
    word: HitWord,
    strength: number,
    x: number,
    y: number,
    ux: number,
    uy: number,
  ): void {
    const p = takePuff(word, strength, PUFF_WIDTH);
    const short = Math.min(cssW, cssH);
    // `juice` already placed the anchor clear of the car; all that is left is the drift.
    p.x = x;
    p.y = y;
    const drift = short * (0.1 + puffRng() * 0.05);
    p.driftX = ux * drift + (puffRng() - 0.5) * short * 0.04;
    p.driftY = uy * drift - short * 0.02;
    p.rot = (puffRng() - 0.5) * 0.22;
    p.spin = (puffRng() - 0.5) * 0.3;
  }

  function ndcToX(n: number): number {
    return (n * 0.5 + 0.5) * cssW;
  }
  function ndcToY(n: number): number {
    return (0.5 - n * 0.5) * cssH;
  }

  function drawSpeedLines(x: number, y: number, dx: number, dy: number, speedFrac: number): void {
    const n = speedLineCount(speedFrac);
    if (n < 2) return;
    const px = -dy;
    const py = dx;
    const scale = Math.min(cssW, cssH);
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.82;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      const hash = Math.sin(i * 12.9898 + seedFrame * 0.5) * 43758.5453;
      const jitter = hash - Math.floor(hash);
      const spread = (t - 0.5) * scale * 0.05 + (jitter - 0.5) * scale * 0.01;
      const len = (0.018 + jitter * 0.05) * scale * (0.6 + speedFrac);
      const ex = x + px * spread;
      const ey = y + py * spread;
      ctx.moveTo(ex - dx * scale * 0.008, ey - dy * scale * 0.008);
      ctx.lineTo(ex - dx * len, ey - dy * len);
    }
    ctx.lineWidth = Math.max(1.2, scale * 0.0035);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /**
   * The last frame's inputs, so `redraw()` can repaint at dt 0 without a `step()`. A
   * resize clears the canvas, and while paused nothing else repaints.
   */
  const frame = {
    carNdcX: 0,
    carNdcY: 0,
    aheadNdcX: 0,
    aheadNdcY: 0,
    exhaustX: 0,
    exhaustY: 0,
    exhaustZ: 0,
    speedFrac: 0,
  };
  let hasFrame = false;

  function paint(dt: number, force: boolean): void {
    const { carNdcX, carNdcY, aheadNdcX, aheadNdcY, exhaustX, exhaustY, exhaustZ, speedFrac } =
      frame;
    time += dt;
    seedFrame = Math.floor(time * 15);

    const x = ndcToX(carNdcX);
    const y = ndcToY(carNdcY);
    carPxX = x;
    carPxY = y;
    let dx = ndcToX(aheadNdcX) - x;
    let dy = ndcToY(aheadNdcY) - y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    behindX = -dx;
    behindY = -dy;

    puffs.advance(dt);
    const dueVroom = advanceTrail(vroom.trail, dt);
    const dueSkree = advanceTrail(skree.trail, dt);
    for (let i = 0; i < dueVroom; i++) {
      spawnTrailPuff('VRRROOM!', vroom.strength, exhaustX, exhaustY, exhaustZ);
    }
    for (let i = 0; i < dueSkree; i++) {
      spawnTrailPuff('SKREEE!', skree.strength, exhaustX, exhaustY, exhaustZ);
    }

    const speedCount = speedLineCount(speedFrac);
    let anyBurst = false;
    for (const b of bursts) {
      if (b.age < b.life) {
        anyBurst = true;
        break;
      }
    }
    const speedLines = speedCount >= 2;
    const overlayDraws =
      speedLines || anyBurst || puffs.live() > 0 || vroom.trail.left > 0 || skree.trail.left > 0;
    if (!force && !overlayDraws && !layer && !drewLastFrame) {
      return;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawSpeedLines(x, y, dx, dy, speedFrac);

    // Oldest first, so a fresh VRRROOM! prints over the SKREEE! it lands in.
    for (const p of puffs.order) {
      if (!p.active) continue;
      const t = p.age / p.life;
      if (t >= 1) continue;
      const sprite = puffSpriteFor(p.word, p.variant);
      const sw = p.size * (1 + 0.2 * t);
      const sh = (sprite.h / sprite.w) * sw;
      const fade = t < 0.5 ? 1 : 1 - (t - 0.5) / 0.5;
      puffCentre(p, project, puffPoint);
      ctx.save();
      // Stepped opacity: smoke that drops in print-sized bites, never a smooth ghost.
      ctx.globalAlpha = Math.ceil(fade * 4) / 4;
      ctx.translate(puffPoint.x, puffPoint.y);
      ctx.rotate(p.rot + p.spin * p.age);
      ctx.drawImage(sprite.canvas, -sw / 2, -sh / 2, sw, sh);
      ctx.restore();
    }

    for (const b of bursts) {
      if (b.age >= b.life) continue;
      b.age += dt;
      if (b.age >= b.life) continue;
      const t = b.age / b.life;
      // Pop in over two frames, settle, then snap out: stepped, never eased smoothly.
      const pop = t < 0.12 ? BURST_POP - t * 1.4 : 1;
      const fade = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
      const sprite = spriteFor(b.word, b.variant);
      const s = b.scale * pop;
      const sw = sprite.w * s;
      const sh = sprite.h * s;
      const bx = clampBurstX(b.x + b.driftX * t, sw * 0.5, cssW);
      const by = clampBurstY(
        b.y + b.driftY * t,
        sh * 0.5,
        cssH,
        Math.min(cssW, cssH) * HUD_BAND,
      );
      ctx.save();
      ctx.globalAlpha = Math.min(1, fade);
      ctx.translate(bx, by);
      ctx.rotate(b.rot);
      ctx.drawImage(sprite.canvas, -sw / 2, -sh / 2, sw, sh);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    const layerDrew = layer ? layer(cssW, cssH, dpr, time) : false;
    drewLastFrame = overlayDraws || layerDrew;
  }

  return {
    resize(w, h, ratio) {
      const cw = Math.max(1, w);
      const ch = Math.max(1, h);
      const d = Math.max(1, ratio);
      if (cw === cssW && ch === cssH && d === dpr && canvas.width > 0) return;
      cssW = cw;
      cssH = ch;
      dpr = d;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      // Bursts were placed against the old screen; a rotate would strand them off it.
      for (const b of bursts) b.age = b.life;
      ensureSprites();
      for (const word of SFX_WORDS) spriteFor(word, 0);
      for (const word of TRAIL_WORDS) puffSpriteFor(word, 0);
      for (const word of HIT_WORDS) puffSpriteFor(word, 0);
    },
    update(
      dt,
      carNdcX,
      carNdcY,
      aheadNdcX,
      aheadNdcY,
      exhaustX,
      exhaustY,
      exhaustZ,
      speedFrac,
    ) {
      frame.carNdcX = carNdcX;
      frame.carNdcY = carNdcY;
      frame.aheadNdcX = aheadNdcX;
      frame.aheadNdcY = aheadNdcY;
      frame.exhaustX = exhaustX;
      frame.exhaustY = exhaustY;
      frame.exhaustZ = exhaustZ;
      frame.speedFrac = speedFrac;
      hasFrame = true;
      paint(dt, false);
    },
    redraw() {
      if (!hasFrame) return;
      paint(0, true);
    },
    fire(word, strength, ndcX, ndcY) {
      if (word === 'WHAM!') {
        const last = lastFired.get(word) ?? -99;
        if (time - last < WORD_COOLDOWN) return;
        lastFired.set(word, time);
        spawnBurst(word, strength, ndcToX(ndcX), ndcToY(ndcY));
        return;
      }
      const state = trailFor(word);
      state.strength = strength;
      armTrail(state.trail);
    },
    puff(word, strength, ndcX, ndcY) {
      const x = ndcToX(ndcX);
      const y = ndcToY(ndcY);
      const dx = x - carPxX;
      const dy = y - carPxY;
      const len = Math.hypot(dx, dy);
      // Drift away from the hero along its screen-space direction; dead-centre goes up.
      spawnHitPuff(
        word,
        strength,
        x,
        y,
        len > 1e-3 ? dx / len : 0,
        len > 1e-3 ? dy / len : -1,
      );
    },
    force(word, strength, ndcX, ndcY) {
      if (word === 'WHAM!') {
        spawnBurst(word, strength, ndcToX(ndcX), ndcToY(ndcY));
        return;
      }
      const state = trailFor(word);
      state.strength = strength;
      armTrail(state.trail);
    },
    setLayer(next) {
      layer = next;
    },
  };
}
