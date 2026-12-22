import type { Track } from '../core/types';

const SQRT1_2 = Math.SQRT1_2;
/** The camera's 2:1 dimetric foreshortening, so the map has the shape the player sees. */
const SQUASH = 0.5;
/** Centreline sample spacing for the map polyline, in metres. */
const SAMPLE_STEP = 2;
/** Fraction of the short screen side the panel is wide (capped so desktop stays small). */
const PANEL_FRACTION = 0.22;
const PANEL_MIN = 72;
const PANEL_MAX = 176;
/** Panel height as a fraction of its width, clamped to the projected track's aspect. */
const PANEL_ASPECT_MIN = 0.42;
const PANEL_ASPECT_MAX = 0.85;
const PAD = 6;
/** CSS border width from style.css; the canvas sits inside it. */
const BORDER = 3;

export interface MinimapPoint {
  x: number;
  y: number;
}

export interface MinimapProjection {
  /** Map pixels per world metre along the screen-horizontal axis. */
  scale: number;
  ox: number;
  oy: number;
}

/** Screen-horizontal / screen-vertical extent of the projected centreline, in metres. */
export interface MinimapExtent {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

/**
 * World XZ → map pixels. Rotates by the camera's 45° azimuth and applies its 2:1
 * elevation squash, so a road heading up-screen in the game also heads up on the map.
 */
export function projectXZ(x: number, z: number, p: MinimapProjection, out: MinimapPoint): MinimapPoint {
  out.x = p.ox + (x - z) * SQRT1_2 * p.scale;
  out.y = p.oy + (x + z) * SQRT1_2 * SQUASH * p.scale;
  return out;
}

/** Uniform-scale fit of a projected extent into `width × height`, centred, with `pad`. */
export function fitProjection(
  extent: MinimapExtent,
  width: number,
  height: number,
  pad: number,
): MinimapProjection {
  const spanU = Math.max(1e-6, extent.maxU - extent.minU);
  const spanV = Math.max(1e-6, extent.maxV - extent.minV);
  const availW = Math.max(1, width - pad * 2);
  const availH = Math.max(1, height - pad * 2);
  const scale = Math.min(availW / spanU, availH / spanV);
  return {
    scale,
    ox: pad + (availW - spanU * scale) / 2 - extent.minU * scale,
    oy: pad + (availH - spanV * scale) / 2 - extent.minV * scale,
  };
}

export interface Minimap {
  setTrack(track: Track, palette: { body: number; stripe: number }): void;
  /** Cheap per-frame car marker; no track re-draw, no canvas work. */
  update(x: number, z: number): void;
  resize(): void;
}

const INK = '#14100a';
const PANEL = '#f1db00';
const ROAD = '#4b4536';
const ACCENT = '#df006d';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function cssColour(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/** A 4 px Ben-Day cell as a repeatable pattern, so the ground carries its screen. */
function screedPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 4;
  tile.height = 4;
  const t = tile.getContext('2d')!;
  t.fillStyle = INK;
  t.globalAlpha = 0.16;
  t.beginPath();
  t.arc(2, 2, 0.85, 0, Math.PI * 2);
  t.fill();
  return ctx.createPattern(tile, 'repeat');
}

export function createMinimap(root: HTMLElement): Minimap {
  const el = document.createElement('div');
  el.className = 'hud-minimap';
  el.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  canvas.className = 'hud-minimap-track';
  const dot = document.createElement('i');
  dot.className = 'hud-minimap-car';
  el.append(canvas, dot);
  root.append(el);

  const ctx = canvas.getContext('2d');
  let us = new Float32Array(0);
  let vs = new Float32Array(0);
  let extent: MinimapExtent | null = null;
  let start = { x: 0, z: 0, rx: 1, rz: 0 };
  let stripe = '#fff';
  let proj: MinimapProjection = { scale: 1, ox: 0, oy: 0 };
  let dotSize = 3;
  let pattern: CanvasPattern | null = null;
  let lastW = 0;
  let lastH = 0;
  let lastDpr = 0;
  let lastInnerW = 0;
  let lastInnerH = 0;
  let lastCarX = NaN;
  let lastCarY = NaN;
  const pt: MinimapPoint = { x: 0, y: 0 };

  function panelSize(): { w: number; h: number } {
    const w = Math.round(
      clamp(Math.min(window.innerWidth, window.innerHeight) * PANEL_FRACTION, PANEL_MIN, PANEL_MAX),
    );
    const spanU = extent ? extent.maxU - extent.minU : 2;
    const spanV = extent ? extent.maxV - extent.minV : 1;
    const h = Math.max(24, Math.round(w * clamp(spanV / spanU, PANEL_ASPECT_MIN, PANEL_ASPECT_MAX)));
    return { w, h };
  }

  /** Two concentric quarter-rings in each corner: the inset's comic mount. */
  function ringCorners(w: number, h: number): void {
    ctx!.strokeStyle = INK;
    ctx!.lineWidth = 1.2;
    const corners: [number, number, number, number][] = [
      [0, 0, 0, Math.PI / 2],
      [w, 0, Math.PI / 2, Math.PI],
      [w, h, Math.PI, Math.PI * 1.5],
      [0, h, Math.PI * 1.5, Math.PI * 2],
    ];
    for (const [cx, cy, a0, a1] of corners) {
      for (const r of [8, 11]) {
        ctx!.beginPath();
        ctx!.arc(cx, cy, r, a0, a1);
        ctx!.stroke();
      }
    }
  }

  function draw(force = false): void {
    if (!ctx || !extent) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const innerW = window.innerWidth;
    const innerH = window.innerHeight;
    const { w, h } = panelSize();
    if (
      !force &&
      lastW === w &&
      lastH === h &&
      lastDpr === dpr &&
      lastInnerW === innerW &&
      lastInnerH === innerH
    ) {
      return;
    }
    lastW = w;
    lastH = h;
    lastDpr = dpr;
    lastInnerW = innerW;
    lastInnerH = innerH;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    el.style.width = `${w + BORDER * 2}px`;
    el.style.height = `${h + BORDER * 2}px`;
    // Integer left keeps the panel on whole device pixels.
    el.style.left = `${Math.round((window.innerWidth - w - BORDER * 2) / 2)}px`;
    proj = fitProjection(extent, w, h, PAD);
    // The projection changed, so the next marker write must run even if the car has not.
    lastCarX = NaN;
    lastCarY = NaN;

    const road = Math.max(2, Math.round(w / 46));
    dotSize = Math.max(4, road + 1);
    dot.style.width = `${dotSize}px`;
    dot.style.height = `${dotSize}px`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();

    ctx.fillStyle = PANEL;
    ctx.fillRect(0, 0, w, h);
    if (!pattern) pattern = screedPattern(ctx);
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
    }

    const path = new Path2D();
    // us/vs already hold the camera-rotated axes, so only the fit is applied here.
    // Rounded to whole map pixels: with an even stroke width that keeps the line crisp
    // instead of leaving it smeared across two anti-aliased half-pixels.
    for (let i = 0; i < us.length; i++) {
      const x = Math.round(proj.ox + us[i]! * proj.scale);
      const y = Math.round(proj.oy + vs[i]! * proj.scale);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = INK;
    ctx.lineWidth = road + 2.5;
    ctx.stroke(path);
    ctx.strokeStyle = ROAD;
    ctx.lineWidth = road;
    ctx.stroke(path);

    // Start/finish: a small ink burst with the livery stripe tick through it.
    const len = Math.hypot(start.rx, start.rz) || 1;
    let tx = ((start.rx - start.rz) / len) * SQRT1_2;
    let ty = ((start.rx + start.rz) / len) * SQRT1_2 * SQUASH;
    const tl = Math.hypot(tx, ty) || 1;
    const tick = Math.max(3, Math.round(w / 30));
    tx = (tx / tl) * tick;
    ty = (ty / tl) * tick;
    projectXZ(start.x, start.z, proj, pt);
    const sx = Math.round(pt.x);
    const sy = Math.round(pt.y);
    ctx.fillStyle = ACCENT;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = i % 2 === 0 ? tick + 2.5 : tick * 0.55;
      const x = sx + Math.cos(a) * r;
      const y = sy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = stripe;
    ctx.lineWidth = Math.max(1, road - 1);
    ctx.beginPath();
    ctx.moveTo(Math.round(sx - tx), Math.round(sy - ty));
    ctx.lineTo(Math.round(sx + tx), Math.round(sy + ty));
    ctx.stroke();

    ringCorners(w, h);
    ctx.restore();
  }

  return {
    setTrack(track, palette) {
      const n = Math.max(24, Math.ceil(track.length / SAMPLE_STEP));
      us = new Float32Array(n + 1);
      vs = new Float32Array(n + 1);
      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (let i = 0; i <= n; i++) {
        const sample = track.sample((i / n) * track.length);
        const u = (sample.pos.x - sample.pos.z) * SQRT1_2;
        const v = (sample.pos.x + sample.pos.z) * SQRT1_2 * SQUASH;
        us[i] = u;
        vs[i] = v;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
        if (i === 0) {
          start = { x: sample.pos.x, z: sample.pos.z, rx: sample.right.x, rz: sample.right.z };
        }
      }
      extent = { minU, maxU, minV, maxV };
      stripe = cssColour(palette.stripe);
      dot.style.background = ACCENT;
      draw(true);
    },
    update(x, z) {
      if (!extent) return;
      projectXZ(x, z, proj, pt);
      const half = dotSize / 2;
      const px = Math.round(pt.x - half);
      const py = Math.round(pt.y - half);
      if (px === lastCarX && py === lastCarY) return;
      lastCarX = px;
      lastCarY = py;
      dot.style.transform = `translate3d(${px}px, ${py}px, 0)`;
    },
    resize() {
      draw();
    },
  };
}
