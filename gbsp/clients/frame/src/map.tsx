import "./base.css";
import { Popover } from "@base-ui/react/popover";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { param, setParams, useHash } from "./hash";
import styles from "./map.module.css";

// World units: x grows to the right and y downwards. A game whose y grows northwards hands the
// part -y.

// A picture the game draws itself, one world unit to each of its pixels, from 0,0.
export interface Picture {
  picture: HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
}

// A pyramid of square tiles, as the hub serves them: level z covers the square in 2^z by 2^z tiles.
export interface Tiles {
  tile(z: number, x: number, y: number): string;
  // For a pyramid whose replies carry the picture rather than being one: the picture's URL, from the tile's.
  image?(url: string): Promise<string>;
  tileSize: number;
  // The deepest level there is, counted from 0.
  maxZoom: number;
  left: number;
  top: number;
  size: number;
}

export interface Kind {
  id: string;
  name: string;
  colour: string;
  // The legend shows the kind's icon and count but not its name, which only a screen reader hears.
  quiet?: boolean;
  // Draws one marker centred on x, y, size device pixels across, turned `turn` radians clockwise
  // (its heading and the map's turn together); a dot in the colour if left out. The legend's icon
  // is drawn with no marker.
  paint?(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, marker?: Marker, turn?: number): void;
  // Across, in screen pixels, for markers with no size of their own.
  size?: number;
  // The zoom, in screen pixels per world unit, from which its markers' labels show; always if left out.
  labelsFrom?: number;
  // What the legend says in place of the number of its markers, such as "2 of 5".
  count?: string;
  // Kept in sight: a marker off the screen is drawn faded at the screen's edge, where the line from
  // here, or the middle, to it leaves the screen, so it points the way to go.
  edge?: boolean;
}

export interface Marker {
  x: number;
  y: number;
  kind: string;
  // Across, in world units; markers without one keep one size on screen at every zoom.
  size?: number;
  // Drawn under the marker, upright.
  label?: string;
  // In place of the kind's, such as a player's own colour.
  colour?: string;
  // Degrees clockwise from the map's up.
  heading?: number;
  // A marker with an id glides from where it was drawn to where it is now, as `here` does.
  id?: string;
}

export interface Here {
  x: number;
  y: number;
  // An area, such as the room the player saved in, rather than a point.
  width?: number;
  height?: number;
  name: string;
  // Degrees clockwise from the map's up; the map-here element turns with it.
  heading?: number;
  // The mark's colour, in place of --frame-map-here.
  colour?: string;
  // Where the player is now: the view follows it as it moves until the player moves the map.
  live?: boolean;
  // How the readout names it, such as "Was at" for a place the game stopped telling; its name if left out.
  readout?: string;
}

export interface Point {
  x: number;
  y: number;
}

// How the game writes a place, so a player reads and types coordinates in the game's own terms.
export interface Coordinates {
  // The fields' names, in the order the game writes them.
  axes: string[];
  show(x: number, y: number): string[];
  read(values: string[]): Point | null;
  // A distance's unit, such as "m", and how many of them make one world unit.
  unit?: string;
  scale?: number;
  // What the game writes between the values; ", " if left out.
  separator?: string;
}

export interface Path {
  points: Point[];
  colour: string;
  // A wider line under it, so it reads on any ground.
  edge?: string;
  // Drawn as a line of dots.
  dashed?: boolean;
}

export interface MapDescription {
  ground: Picture | Tiles;
  markers?: Marker[];
  // The legend, in order; a kind with no markers is left out of it.
  kinds?: Kind[];
  here?: Here;
  // What the map shows, for a screen reader.
  label: string;
  // A sentence under the legend.
  note?: string;
  // The view is kept while the key stays the same, and fitted to the new ground when it changes.
  key?: string;
  // Screen pixels per world unit that the map opens at on here, and that recentring zooms in to.
  closeUp?: number;
  // Lines drawn under the markers, such as the way the player walked.
  paths?: Path[];
  // "pick": a chip picks its kind out and dims the rest. "show": each chip shows or hides its kind.
  legend?: "pick" | "show";
  // With these, the map has a readout of where things are and a tool to drop a pin at a coordinate.
  coordinates?: Coordinates;
  // Listed in the readout with their coordinates and how far they are from here.
  places?: (Point & { name: string })[];
}

const MARKER_PX = 16;
const MIN_MARKER_PX = 12;
const DIM = 0.3;
// Enough for a few screens of the smallest tiles at a desktop's size, so tiles on screen are never dropped mid-draw.
const MAX_TILES = 1500;
const TILE_RETRY_MS = 5000;
const PAN_PX = 60;
const MAX_ZOOM = 24;
// Positions arrive about once a second; a glide lasts as long as the last update took, within these.
const GLIDE_MS = [100, 2000] as const;
// A jump farther than this share of the map is a teleport, drawn at once.
const TELEPORT = 1 / 40;
const LABEL_GAP = 2;
const EDGE_PX = 22;
const EDGE_ALPHA = 0.65;
// A finger resting on a phone wanders a few pixels; that is not the player moving the map away.
const DRAG_PX = 8;
const HERE = "\0here";

const isTiles = (g: Picture | Tiles): g is Tiles => "tile" in g;
const extent = (g: Picture | Tiles) => (isTiles(g) ? { left: g.left, top: g.top, width: g.size, height: g.size } : { left: 0, top: 0, width: g.width, height: g.height });
const radians = (degrees: number) => (degrees * Math.PI) / 180;

function dot(ctx: CanvasRenderingContext2D, colour: string, x: number, y: number, size: number) {
  ctx.beginPath();
  ctx.arc(x, y, size / 2, 0, Math.PI * 2);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.lineWidth = Math.max(1, size / 8);
  ctx.strokeStyle = "#000";
  ctx.stroke();
}

const Icon = memo(function Icon({ kind }: { kind: Kind }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = canvas.current!;
    const ratio = devicePixelRatio || 1;
    c.width = c.height = Math.round(MARKER_PX * 1.5 * ratio);
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    const middle = c.width / 2;
    if (kind.paint) kind.paint(ctx, middle, middle, MARKER_PX * ratio);
    else dot(ctx, kind.colour, middle, middle, MARKER_PX * ratio);
  }, [kind.paint, kind.colour]);
  return <canvas ref={canvas} className={styles.icon} data-part="map-icon" aria-hidden="true" />;
});

interface Parts {
  map: HTMLDivElement;
  surface: HTMLDivElement;
  picture: HTMLDivElement;
  tiles: HTMLCanvasElement;
  marks: HTMLCanvasElement;
  here: HTMLSpanElement;
  readout: HTMLDivElement;
  legend: HTMLDivElement;
}

interface Pose extends Point {
  heading?: number;
}

interface Glide {
  from: Pose;
  to: Pose;
  start: number;
  duration: number;
}

// What the tools show, which changes only when the player presses one or moves the map.
export interface Mode {
  follow: boolean;
  rotating: boolean;
  pin: Point | null;
}

function glided(g: Glide, now: number): Pose {
  const t = Math.min(1, Math.max(0, (now - g.start) / g.duration));
  const { from, to } = g;
  const pose: Pose = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  if (to.heading !== undefined) {
    const was = from.heading ?? to.heading;
    // The glided heading can be any number of turns round, and JS's % keeps the sign.
    pose.heading = was + (((((to.heading - was) % 360) + 540) % 360) - 180) * t;
  }
  return pose;
}

// The pin is a place in the world rather than in a save, so it is kept on the device for the game,
// whose page has a path of its own, and not in the fragment, which choosing a save clears.
const pinKey = () => `gbsp:${location.pathname}:pin`;

function storedPin(): Point | null {
  try {
    const p = JSON.parse(localStorage.getItem(pinKey()) ?? "null");
    return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? { x: p.x, y: p.y } : null;
  } catch {
    return null;
  }
}

// The panning, zooming and drawing, which change every frame and so stay out of the components.
class Surface {
  desc: MapDescription | null = null;
  picked: string | null = null;
  hidden = new Set<string>();
  mode: Mode = { follow: true, rotating: false, pin: storedPin() };
  private listeners = new Set<() => void>();
  private key: string | null = null;
  private placed = false;
  private view = { x: 0, y: 0, scale: 1, turn: 0 };
  private box = { width: 0, top: 0, bottom: 0, middle: 0 };
  private frame = 0;
  private tiles = new Map<string, { img: HTMLImageElement; ready: boolean }>();
  private pointers = new Map<number, { x: number; y: number }>();
  private resize: ResizeObserver;
  private glides = new Map<string, Glide>();
  private updated = 0;
  private ink = { label: "#fff", edge: "#000", pin: "#f00", font: "bold 13px sans-serif" };
  private written = { readout: "", markers: "", labels: "", edges: "", turn: "" };

  constructor(private p: Parts) {
    p.readout.hidden = true;
    const s = p.surface;
    s.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: [PAN_PX, 0], ArrowRight: [-PAN_PX, 0], ArrowUp: [0, PAN_PX], ArrowDown: [0, -PAN_PX] }[e.key];
      if (step) this.pan(step[0]!, step[1]!);
      else if (e.key === "+" || e.key === "=") this.zoomAt(2);
      else if (e.key === "-") this.zoomAt(0.5);
      else if (e.key === "0") this.centre();
      else return;
      e.preventDefault();
    });
    s.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const box = s.getBoundingClientRect();
        this.zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.002)), e.clientX - box.left, e.clientY - box.top);
      },
      { passive: false },
    );
    const spread = () => {
      const [a, b] = [...this.pointers.values()];
      return a && b ? { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
    };
    const down = new Map<number, { x: number; y: number }>();
    // A pinch ends one finger at a time, and the last one's moves are not a drag.
    let pinched = false;
    s.addEventListener("pointerdown", (e) => {
      s.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      pinched ||= this.pointers.size > 1;
    });
    s.addEventListener("pointermove", (e) => {
      const was = this.pointers.get(e.pointerId);
      if (!was) return;
      const before = spread();
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = spread();
      // While following, a pinch only zooms, about here, so the map keeps following.
      if (before && after) {
        const box = s.getBoundingClientRect();
        this.zoomAt(after.d / before.d, after.x - box.left, after.y - box.top);
        if (!this.following()) this.pan(after.x - before.x, after.y - before.y);
      } else if (this.pointers.size === 1 && (e.clientX !== was.x || e.clientY !== was.y)) {
        const start = down.get(e.pointerId)!;
        if (this.following() && (pinched || Math.hypot(e.clientX - start.x, e.clientY - start.y) <= DRAG_PX)) return;
        this.pan(e.clientX - was.x, e.clientY - was.y);
      }
    });
    for (const end of ["pointerup", "pointercancel"]) {
      s.addEventListener(end, (e) => {
        this.pointers.delete((e as PointerEvent).pointerId);
        down.delete((e as PointerEvent).pointerId);
        if (!this.pointers.size) pinched = false;
      });
    }
    this.resize = new ResizeObserver(() => (this.placed ? this.schedule() : this.place()));
    this.resize.observe(s);
  }

  stop() {
    this.resize.disconnect();
    cancelAnimationFrame(this.frame);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getMode = () => this.mode;

  private set(change: Partial<Mode>) {
    if (Object.entries(change).every(([k, v]) => this.mode[k as keyof Mode] === v)) return;
    this.mode = { ...this.mode, ...change };
    this.listeners.forEach((l) => l());
    this.schedule();
  }

  show(desc: MapDescription, picked: string | null, hidden: Set<string>) {
    const g = desc.ground;
    if (!isTiles(g)) {
      g.picture.classList.add(styles.picture!);
      g.picture.dataset.part = "map-picture";
      if (g.picture.parentElement !== this.p.picture) this.p.picture.replaceChildren(g.picture);
    } else this.p.picture.replaceChildren();
    const was = this.desc;
    if (desc !== was) this.retarget(desc);
    this.desc = desc;
    this.picked = picked;
    this.hidden = hidden;
    const css = getComputedStyle(this.p.marks);
    const prop = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    this.ink = { label: prop("--frame-map-label", "#fff"), edge: prop("--frame-map-label-edge", "#000"), pin: prop("--frame-map-pin", "#f00"), font: `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}` };
    if ((desc.key ?? "") !== this.key) {
      this.key = desc.key ?? "";
      this.placed = false;
    }
    if (!this.placed) this.place();
    // When here becomes another thing, as when the player enters the world or another save's place
    // is shown, the map goes to it, close up, wherever the player had moved the map.
    else if (desc.here && (desc.here.live ? !was?.here?.live : desc.closeUp !== undefined && (was?.here?.live || desc.here.x !== was?.here?.x || desc.here.y !== was?.here?.y))) this.centre(desc.here);
    this.schedule();
  }

  // Each mover glides from where it is drawn to its new place over the time the last update took,
  // arriving about when the next one is due.
  private retarget(desc: MapDescription) {
    const targets = new Map<string, Pose>();
    if (desc.here) targets.set(HERE, desc.here);
    for (const m of desc.markers ?? []) if (m.id !== undefined) targets.set(m.id, m);
    const moved = [...targets].some(([id, t]) => {
      const to = this.glides.get(id)?.to;
      return !to || to.x !== t.x || to.y !== t.y || to.heading !== t.heading;
    });
    if (!moved && targets.size === this.glides.size) return;
    const now = performance.now();
    const duration = Math.min(GLIDE_MS[1], Math.max(GLIDE_MS[0], now - this.updated));
    this.updated = now;
    const e = extent(desc.ground);
    const far = Math.max(e.width, e.height) * TELEPORT;
    const next = new Map<string, Glide>();
    for (const [id, t] of targets) {
      const to = { x: t.x, y: t.y, heading: t.heading };
      const old = this.glides.get(id);
      const at = old && glided(old, now);
      next.set(id, { from: at && Math.hypot(at.x - to.x, at.y - to.y) <= far ? at : to, to, start: now, duration });
    }
    this.glides = next;
  }

  private pose(id: string, fallback: Pose, now: number): Pose {
    const g = this.glides.get(id);
    return g ? glided(g, now) : fallback;
  }

  // The part of the surface not covered by the frame's head above or the legend below. The readout
  // is left in, since it grows when the player drags the map and would move it under their finger.
  private area() {
    const box = this.p.surface.getBoundingClientRect();
    const headBottom = document.querySelector("[data-part=head]")?.getBoundingClientRect().bottom ?? 0;
    const top = Math.max(0, Math.min(box.height / 2, headBottom - box.top));
    const legend = this.p.legend.hidden ? box.bottom : this.p.legend.getBoundingClientRect().top;
    const bottom = Math.max(box.height / 2, Math.min(box.height, legend - box.top));
    return (this.box = { width: box.width, top, bottom, middle: (top + bottom) / 2 });
  }

  private fitScale() {
    if (!this.desc) return 1;
    const e = extent(this.desc.ground);
    const a = this.area();
    return Math.min(a.width / e.width, (a.bottom - a.top) / e.height) * 0.95 || 1;
  }

  private place() {
    const h = this.desc?.here;
    if (h && (h.live || this.desc!.closeUp !== undefined)) this.centre();
    else this.fit();
    this.placed = this.p.surface.clientWidth > 0;
  }

  fit() {
    if (!this.desc) return;
    const e = extent(this.desc.ground);
    this.view.scale = this.fitScale();
    this.view.x = e.left + e.width / 2;
    this.view.y = e.top + e.height / 2;
    this.set({ follow: true });
    this.schedule();
  }

  // On here as it is drawn now, or on where a here that changed is going.
  centre(to?: Pose) {
    const h = this.desc?.here;
    if (!h) return this.fit();
    this.view.scale = Math.max(this.view.scale, this.desc!.closeUp ?? this.fitScale() * 3);
    const at = to ?? this.pose(HERE, h, performance.now());
    this.view.x = at.x + (h.width ?? 0) / 2;
    this.view.y = at.y + (h.height ?? 0) / 2;
    this.set({ follow: true });
    this.schedule();
  }

  rotate() {
    this.set({ rotating: !this.mode.rotating });
  }

  // Drops the pin and moves the view there; no pin clears it.
  pin(p: Point | null) {
    try {
      if (p) localStorage.setItem(pinKey(), JSON.stringify(p));
      else localStorage.removeItem(pinKey());
    } catch {}
    if (p) {
      this.view.x = p.x;
      this.view.y = p.y;
      this.set({ pin: p, follow: false });
    } else this.set({ pin: null });
  }

  private following() {
    return this.mode.follow && !!this.desc?.here?.live;
  }

  private toScreen(x: number, y: number): [number, number] {
    const { view: v, box: a } = this;
    const [dx, dy] = [(x - v.x) * v.scale, (y - v.y) * v.scale];
    if (!v.turn) return [a.width / 2 + dx, a.middle + dy];
    const [c, s] = [Math.cos(v.turn), Math.sin(v.turn)];
    return [a.width / 2 + dx * c - dy * s, a.middle + dx * s + dy * c];
  }

  private fromScreen(sx: number, sy: number): Point {
    const { view: v, box: a } = this;
    const [dx, dy] = [sx - a.width / 2, sy - a.middle];
    const [c, s] = [Math.cos(v.turn), Math.sin(v.turn)];
    return { x: v.x + (dx * c + dy * s) / v.scale, y: v.y + (dy * c - dx * s) / v.scale };
  }

  zoomAt(factor: number, sx?: number, sy?: number) {
    if (!this.desc) return;
    const a = this.area();
    const v = this.view;
    // While following, the view stays on here, so it zooms about the middle.
    const [px, py] = this.following() ? [a.width / 2, a.middle] : [sx ?? a.width / 2, sy ?? a.middle];
    const before = this.fromScreen(px, py);
    const base = this.fitScale();
    v.scale = Math.min(base * MAX_ZOOM, Math.max(base / 2, v.scale * factor));
    const after = this.fromScreen(px, py);
    v.x += before.x - after.x;
    v.y += before.y - after.y;
    this.schedule();
  }

  private pan(dx: number, dy: number) {
    if (!this.desc) return;
    this.area();
    const e = extent(this.desc.ground);
    const to = this.fromScreen(this.box.width / 2 - dx, this.box.middle - dy);
    this.view.x = Math.min(e.left + e.width, Math.max(e.left, to.x));
    this.view.y = Math.min(e.top + e.height, Math.max(e.top, to.y));
    this.set({ follow: false });
    this.schedule();
  }

  schedule() {
    this.frame ||= requestAnimationFrame(() => this.draw());
  }

  private sized(canvas: HTMLCanvasElement) {
    const ratio = devicePixelRatio || 1;
    const s = this.p.surface;
    const [w, h] = [Math.round(s.clientWidth * ratio), Math.round(s.clientHeight * ratio)];
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, ratio };
  }

  private draw() {
    this.frame = 0;
    const desc = this.desc;
    if (!desc || !this.p.surface.clientWidth) return;
    const now = performance.now();
    this.area();
    const h = desc.here;
    const here = h && this.pose(HERE, h, now);
    if (here && this.following()) {
      this.view.x = here.x + (h.width ?? 0) / 2;
      this.view.y = here.y + (h.height ?? 0) / 2;
    }
    this.view.turn = this.mode.rotating && here?.heading !== undefined ? -radians(here.heading) : 0;
    const g = desc.ground;
    if (isTiles(g)) this.drawTiles(g);
    else {
      const [x, y] = this.toScreen(0, 0);
      const turn = this.view.turn ? ` rotate(${this.view.turn}rad)` : "";
      g.picture.style.transform = `translate(${x}px, ${y}px)${turn} scale(${this.view.scale})`;
      // Nearest-neighbour scaling drops whole one-pixel edges when a picture is drawn smaller than its pixels.
      g.picture.classList.toggle(styles.pixelated!, this.view.scale * (devicePixelRatio || 1) >= 1);
    }
    this.drawMarks(desc, here, now);
    this.drawHere(h, here);
    this.writeReadout(desc);
    const turn = `${Math.round((this.view.turn * 1800) / Math.PI) / 10}deg`;
    if (turn !== this.written.turn) {
      this.written.turn = turn;
      this.p.map.style.setProperty("--frame-map-turn", turn);
    }
    if ([...this.glides.values()].some((g) => now < g.start + g.duration && (g.from.x !== g.to.x || g.from.y !== g.to.y || g.from.heading !== g.to.heading))) this.schedule();
  }

  private drawHere(h: Here | undefined, at: Pose | undefined) {
    const el = this.p.here;
    el.hidden = !h;
    if (!h || !at) return;
    const [x, y] = this.toScreen(at.x, at.y);
    // A point moves every frame while it glides, so it moves by translate, which needs no layout;
    // being zero wide, it needs no centring, and its rotate turns it about itself.
    if (h.width) Object.assign(el.style, { left: `${x}px`, top: `${y}px`, translate: "", width: `${h.width * this.view.scale}px`, height: `${(h.height ?? 0) * this.view.scale}px` });
    else Object.assign(el.style, { left: "0", top: "0", translate: `${x}px ${y}px`, width: "0", height: "0" });
    el.toggleAttribute("data-point", !h.width);
    el.toggleAttribute("data-heading", at.heading !== undefined);
    if (at.heading !== undefined) el.style.setProperty("--frame-map-heading", `${at.heading + (this.view.turn * 180) / Math.PI}deg`);
    if (h.colour) el.style.setProperty("--frame-map-here", h.colour);
    else el.style.removeProperty("--frame-map-here");
  }

  private drawMarks(desc: MapDescription, here: Pose | undefined, now: number) {
    const { ctx, ratio } = this.sized(this.p.marks);
    const kinds = new Map(desc.kinds?.map((k) => [k.id, k]));
    const picked = this.picked;
    const line = (points: Point[], colour: string, edge: string | undefined, dashed: boolean | undefined) => {
      if (points.length < 2) return;
      ctx.beginPath();
      for (const [i, p] of points.entries()) {
        const [x, y] = this.toScreen(p.x, p.y);
        if (i) ctx.lineTo(x * ratio, y * ratio);
        else ctx.moveTo(x * ratio, y * ratio);
      }
      ctx.setLineDash(dashed ? [0.1, 7 * ratio] : []);
      ctx.lineCap = ctx.lineJoin = "round";
      if (edge) {
        ctx.lineWidth = 6 * ratio;
        ctx.strokeStyle = edge;
        ctx.stroke();
      }
      ctx.lineWidth = 3.5 * ratio;
      ctx.strokeStyle = colour;
      ctx.stroke();
      ctx.setLineDash([]);
    };
    for (const p of desc.paths ?? []) line(p.points, p.colour, p.edge, p.dashed);

    // The picked-out kind goes last, so a dimmed marker never covers it.
    const markers = (desc.markers ?? []).filter((m) => !this.hidden.has(m.kind)).toSorted((a, b) => Number(a.kind === picked) - Number(b.kind === picked));
    const labels: [string, number, number, number][] = [];
    const edges: string[] = [];
    const box = this.box;
    const [left, top, right, bottom] = [EDGE_PX, box.top + EDGE_PX, box.width - EDGE_PX, box.bottom - EDGE_PX];
    const from = here ? this.toScreen(here.x, here.y) : [box.width / 2, box.middle];
    const [fx, fy] = [Math.min(right, Math.max(left, from[0]!)), Math.min(bottom, Math.max(top, from[1]!))];
    for (const m of markers) {
      const at = m.id === undefined ? m : this.pose(m.id, m, now);
      let [x, y] = this.toScreen(at.x, at.y);
      const kind = kinds.get(m.kind);
      const size = m.size ? Math.max(m.size * this.view.scale, MIN_MARKER_PX) * ratio : (kind?.size ?? MARKER_PX) * ratio;
      let alpha = picked === null || m.kind === picked ? 1 : DIM;
      if (kind?.edge && (x < left || x > right || y < top || y > bottom)) {
        const [dx, dy] = [x - fx, y - fy];
        const reach = (d: number, start: number, low: number, high: number) => (d > 0 ? (high - start) / d : d < 0 ? (low - start) / d : Infinity);
        const t = Math.min(reach(dx, fx, left, right), reach(dy, fy, top, bottom));
        [x, y] = [fx + t * dx, fy + t * dy];
        alpha *= EDGE_ALPHA;
        edges.push(`${Math.round(x)},${Math.round(y)}`);
      }
      ctx.globalAlpha = alpha;
      if (kind?.paint) kind.paint(ctx, x * ratio, y * ratio, size, m, radians(at.heading ?? 0) + this.view.turn);
      else dot(ctx, m.colour ?? kind?.colour ?? "#ddd", x * ratio, y * ratio, size);
      if (m.label && this.view.scale >= (kind?.labelsFrom ?? 0)) labels.push([m.label, x, y + size / ratio / 2 + LABEL_GAP, alpha]);
    }
    ctx.globalAlpha = 1;

    const pin = this.mode.pin;
    if (pin && this.desc?.coordinates) {
      if (here) line([here, pin], this.ink.pin, this.ink.edge, true);
      const [x, y] = this.toScreen(pin.x, pin.y);
      this.drawPin(ctx, x * ratio, y * ratio, ratio);
    }

    // Labels and the crosshair are laid out in screen pixels.
    ctx.scale(ratio, ratio);
    ctx.font = this.ink.font;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    for (const [text, x, y, alpha] of labels) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = this.ink.edge;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = this.ink.label;
      ctx.fillText(text, x, y);
    }
    ctx.globalAlpha = 1;

    if (desc.coordinates && !this.mode.follow) {
      const [cx, cy] = [this.box.width / 2, this.box.middle];
      ctx.beginPath();
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        ctx.moveTo(cx + dx * 4, cy + dy * 4);
        ctx.lineTo(cx + dx * 12, cy + dy * 12);
      }
      ctx.lineCap = "round";
      ctx.lineWidth = 5;
      ctx.strokeStyle = this.ink.edge;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = this.ink.label;
      ctx.stroke();
    }

    // Read by smoke tests, which cannot see into the canvas.
    const [count, labelled] = [String(markers.length), String(labels.length)];
    if (count !== this.written.markers) this.p.marks.dataset.markers = this.written.markers = count;
    if (labelled !== this.written.labels) this.p.marks.dataset.labels = this.written.labels = labelled;
    const edged = edges.join(" ");
    if (edged !== this.written.edges) this.p.marks.dataset.edges = this.written.edges = edged;
  }

  private drawPin(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x - 12 * r, y - 14 * r, x - 10 * r, y - 28 * r, x, y - 28 * r);
    ctx.bezierCurveTo(x + 10 * r, y - 28 * r, x + 12 * r, y - 14 * r, x, y);
    ctx.lineWidth = 3 * r;
    ctx.strokeStyle = this.ink.edge;
    ctx.stroke();
    ctx.fillStyle = this.ink.pin;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y - 18 * r, 4 * r, 0, Math.PI * 2);
    ctx.fillStyle = this.ink.edge;
    ctx.fill();
  }

  private writeReadout(desc: MapDescription) {
    const c = desc.coordinates;
    const rows: [string, string, string][] = [];
    if (c) {
      const at = (p: Point) => c.show(p.x, p.y).join(c.separator ?? ", ");
      const h = desc.here;
      const far = (p: Point) => (h ? `${Math.round(Math.hypot(p.x - h.x, p.y - h.y) * (c.scale ?? 1)).toLocaleString("en")}${c.unit ? ` ${c.unit}` : ""}` : "");
      if (h) rows.push([h.readout ?? h.name, at(h), ""]);
      for (const p of desc.places ?? []) rows.push([p.name, at(p), far(p)]);
      if (this.mode.pin) rows.push(["Pin", at(this.mode.pin), far(this.mode.pin)]);
      if (!this.mode.follow) rows.push(["View", at(this.view), ""]);
    }
    const key = JSON.stringify(rows);
    if (key === this.written.readout) return;
    this.written.readout = key;
    const r = this.p.readout;
    r.hidden = !rows.length;
    r.replaceChildren(
      ...rows.map(([name, at, far]) => {
        const row = document.createElement("p");
        row.className = styles.row!;
        row.dataset.part = "map-row";
        const [n, v] = [document.createElement("span"), document.createElement("span")];
        n.dataset.part = "map-row-name";
        n.textContent = `${name}:`;
        v.dataset.part = "map-row-at";
        v.textContent = at;
        if (far) {
          const f = document.createElement("small");
          f.dataset.part = "map-row-far";
          f.textContent = ` · ${far}`;
          v.append(f);
        }
        row.append(n, v);
        return row;
      }),
    );
  }

  private drawTiles(g: Tiles) {
    const { ctx, ratio } = this.sized(this.p.tiles);
    const v = this.view;
    // The level whose pixels are about as dense as the screen's.
    const level = Math.max(0, Math.min(g.maxZoom, Math.ceil(Math.log2((v.scale * ratio * g.size) / g.tileSize))));
    const n = 2 ** level;
    const world = g.size / n;
    const s = this.p.surface;
    const corners = [[0, 0], [s.clientWidth, 0], [0, s.clientHeight], [s.clientWidth, s.clientHeight]].map(([x, y]) => this.fromScreen(x!, y!));
    const xs = corners.map((c) => (c.x - g.left) / world);
    const ys = corners.map((c) => (c.y - g.top) / world);
    const index = (i: number) => Math.max(0, Math.min(n - 1, Math.floor(i)));
    // World units onto device pixels, turned with the view.
    const [a, b] = [Math.cos(v.turn) * v.scale * ratio, Math.sin(v.turn) * v.scale * ratio];
    const [ox, oy] = this.toScreen(0, 0);
    ctx.setTransform(a, b, -b, a, ox * ratio, oy * ratio);
    // A screen pixel of overlap hides the seams between tiles.
    const side = world + 1 / v.scale;
    for (let x = index(Math.min(...xs)); x <= index(Math.max(...xs)); x++) {
      for (let y = index(Math.min(...ys)); y <= index(Math.max(...ys)); y++) {
        this.request(g, level, x, y);
        // Until a tile arrives, the matching part of the nearest loaded parent stands in for it.
        for (let z = level, d = 0; z >= 0; z--, d++) {
          const t = this.tiles.get(g.tile(z, x >> d, y >> d));
          if (!t?.ready) {
            this.request(g, z, x >> d, y >> d);
            continue;
          }
          const part = g.tileSize >> d;
          ctx.drawImage(t.img, (x - ((x >> d) << d)) * part, (y - ((y >> d) << d)) * part, part, part, g.left + x * world, g.top + y * world, side, side);
          break;
        }
      }
    }
  }

  // Least recently used tiles are dropped once the cache is full.
  private request(g: Tiles, z: number, x: number, y: number) {
    const url = g.tile(z, x, y);
    let t = this.tiles.get(url);
    if (t) this.tiles.delete(url);
    else {
      const tile = { img: new Image(), ready: false };
      tile.img.onload = () => {
        tile.ready = true;
        this.schedule();
      };
      // A tile the hub could not give, say while it was busy, is asked for again later.
      const failed = () => setTimeout(() => this.tiles.get(url) === tile && this.tiles.delete(url) && this.schedule(), TILE_RETRY_MS);
      tile.img.onerror = failed;
      if (g.image) g.image(url).then((src) => (tile.img.src = src), failed);
      else tile.img.src = url;
      t = tile;
      if (this.tiles.size >= MAX_TILES) this.tiles.delete(this.tiles.keys().next().value!);
    }
    this.tiles.set(url, t);
  }
}

const idle: Mode = { follow: true, rotating: false, pin: null };
const noStore = { subscribe: () => () => {}, getMode: () => idle };

const NorthArrow = () => (
  <svg className={styles.glyph} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3l5 9h-10z" fill="currentColor" />
    <path d="M12 21l5-9h-10z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
);

const PinGlyph = () => (
  <svg className={styles.glyph} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 21s-6-6.2-6-11a6 6 0 0 1 12 0c0 4.8-6 11-6 11z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    <circle cx="12" cy="10" r="2" fill="currentColor" />
  </svg>
);

// A coordinate to go to, typed in the game's own terms; Go drops the pin there and moves the view.
function PinTool({ coordinates, pin, onPin }: { coordinates: Coordinates; pin: Point | null; onPin(p: Point | null): void }) {
  const [open, setOpen] = useState(false);
  const [wrong, setWrong] = useState(false);
  const shown = pin ? coordinates.show(pin.x, pin.y) : [];
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setWrong(false);
      }}
    >
      <Popover.Trigger className={styles.tool} data-part="map-tool" data-tool="pin" data-box data-pinned={pin ? "" : undefined} aria-label="Go to a coordinate">
        <PinGlyph />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} side="top" align="end" sideOffset={8} collisionPadding={8}>
          <Popover.Popup className={styles.popup} data-part="map-pin" data-box>
            <Popover.Title className={styles.title} data-part="map-pin-title">
              Go to
            </Popover.Title>
            <form
              className={styles.form}
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                const values = coordinates.axes.map((_, i) => ((e.currentTarget.elements.namedItem(`axis${i}`) as HTMLInputElement | null)?.value ?? "").trim());
                const p = coordinates.read(values);
                if (!p) return setWrong(true);
                onPin(p);
                setOpen(false);
              }}
            >
              <div className={styles.fields}>
                {coordinates.axes.map((axis, i) => (
                  <label key={axis} className={styles.field} data-part="map-pin-field">
                    <span>{axis}</span>
                    <input name={`axis${i}`} defaultValue={shown[i] ?? ""} autoComplete="off" aria-invalid={wrong || undefined} data-box />
                  </label>
                ))}
              </div>
              {wrong && (
                <p className={styles.wrong} data-part="map-pin-wrong" role="alert">
                  Give a number for each.
                </p>
              )}
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.action}
                  data-part="map-pin-clear"
                  data-box
                  disabled={!pin}
                  onClick={() => {
                    onPin(null);
                    setOpen(false);
                  }}
                >
                  Clear pin
                </button>
                <button type="submit" className={styles.action} data-part="map-pin-go" data-box>
                  Go
                </button>
              </div>
            </form>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const listed = (value: string | null) => new Set(value ? value.split(",") : []);

// A map the player pans and zooms, with a legend of its kinds of marker. In "pick", the default,
// a chip picks its kind out, kept in the URL's fragment as pick=, and onPick hears each change so a
// game can redraw its ground to match; in "show", each chip shows or hides its kind, and the hidden
// are kept as hide=.
export const MapPart = memo(function MapPart({ map, onPick }: { map: MapDescription; onPick?(kind: string | null): void }) {
  const root = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const tiles = useRef<HTMLCanvasElement>(null);
  const marks = useRef<HTMLCanvasElement>(null);
  const here = useRef<HTMLSpanElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const legend = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Surface | null>(null);
  const store = engine ?? noStore;
  const mode = useSyncExternalStore(store.subscribe, store.getMode);

  useHash();
  const showing = map.legend === "show";
  const asked = showing ? null : param("pick");
  const picked = asked !== null && map.markers?.some((m) => m.kind === asked) ? asked : null;
  const hideParam = showing ? param("hide") : null;
  const hidden = useRef({ value: null as string | null, set: new Set<string>() }).current;
  if (hidden.value !== hideParam) Object.assign(hidden, { value: hideParam, set: listed(hideParam) });

  useLayoutEffect(() => {
    const e = new Surface({ map: root.current!, surface: surface.current!, picture: picture.current!, tiles: tiles.current!, marks: marks.current!, here: here.current!, readout: readout.current!, legend: legend.current! });
    setEngine(e);
    return () => e.stop();
  }, []);
  useLayoutEffect(() => engine?.show(map, picked, hidden.set), [engine, map, picked, hidden.set]);

  const told = useRef<string | null>(null);
  useEffect(() => {
    if (showing) return;
    // Only while shown: a hidden map's markers may be another save's.
    if (asked !== picked && surface.current?.checkVisibility()) setParams({ pick: picked });
    if (told.current === picked) return;
    told.current = picked;
    onPick?.(picked);
  }, [asked, picked]);

  const counts = new Map<string, number>();
  for (const m of map.markers ?? []) counts.set(m.kind, (counts.get(m.kind) ?? 0) + 1);
  const kinds = (map.kinds ?? []).filter((k) => counts.has(k.id));
  const count = (k: Kind) => k.count ?? String(counts.get(k.id));
  const nameOf = (id: string) => map.kinds?.find((k) => k.id === id)?.name ?? id;
  const said = showing ? kinds.filter((k) => hidden.set.has(k.id)).map((k) => `; ${k.name} hidden`).join("") : picked === null ? "" : `; ${nameOf(picked)} picked out`;
  // With coordinates, here is named in the readout rather than the legend.
  const hereEntry = map.here && !map.coordinates;
  const empty = !hereEntry && !kinds.length && !map.note;
  const live = !!map.here?.live;
  const chips = kinds.map((k) => (
    <Toggle key={k.id} value={k.id} className={styles.chip} data-part="chip" data-kind={k.id} data-box aria-label={`${k.name}, ${count(k)}`}>
      <Icon kind={k} />
      {!k.quiet && <span data-part="chip-name">{k.name}</span>}
      <span data-part="map-count">{count(k)}</span>
    </Toggle>
  ));

  return (
    <div ref={root} className={styles.map} data-part="map">
      {/* An application, so a screen reader passes the arrow keys to it rather than reading on. */}
      <div
        ref={surface}
        className={styles.surface}
        data-part="map-surface"
        tabIndex={0}
        role="application"
        aria-roledescription="map"
        aria-label={map.label + said}
        aria-description="Arrow keys move the map, plus and minus zoom, and 0 recentres it."
      >
        <div className={styles.ground} data-part="map-ground">
          <canvas ref={tiles} className={styles.tiles} data-part="map-tiles" hidden={!isTiles(map.ground)} />
          {/* The game's own picture is put here as it is, outside what the component draws. */}
          <div ref={picture} className={styles.ground} />
        </div>
        <canvas ref={marks} className={styles.marks} data-part="map-marks" />
        <span ref={here} className={styles.here} data-part="map-here" hidden />
      </div>
      <div className={styles.over}>
        <div className={styles.bar}>
          <div ref={readout} className={styles.readout} data-part="map-readout" data-box />
          <div className={styles.tools} data-part="map-tools">
            <button type="button" className={styles.tool} data-part="map-tool" data-tool="zoom-in" data-box aria-label="Zoom in" onClick={() => engine?.zoomAt(2)}>
              +
            </button>
            <button type="button" className={styles.tool} data-part="map-tool" data-tool="zoom-out" data-box aria-label="Zoom out" onClick={() => engine?.zoomAt(0.5)}>
              −
            </button>
            <button
              type="button"
              className={styles.tool}
              data-part="map-tool"
              data-tool="recentre"
              data-recentre
              data-box
              aria-label={map.here ? `${live ? "Follow" : "Centre on"} ${map.here.name}` : "Show the whole map"}
              aria-pressed={live ? mode.follow : undefined}
              onClick={() => engine?.centre()}
            >
              ◎
            </button>
            {map.here?.heading !== undefined && (
              <button type="button" className={styles.tool} data-part="map-tool" data-tool="rotate" data-box aria-label="Turn the map with your heading" aria-pressed={mode.rotating} onClick={() => engine?.rotate()}>
                <NorthArrow />
              </button>
            )}
            {map.coordinates && <PinTool coordinates={map.coordinates} pin={mode.pin} onPin={(p) => engine?.pin(p)} />}
          </div>
        </div>
        <div ref={legend} className={styles.legend} data-part="map-legend" data-box hidden={empty}>
          {hereEntry && (
            <p className={styles.hereEntry} data-part="map-here-entry">
              <span className={styles.swatch} />
              {map.here!.name}
            </p>
          )}
          {kinds.length > 0 &&
            (showing ? (
              <ToggleGroup
                multiple
                className={styles.kinds}
                data-part="map-kinds"
                aria-label="Show or hide each kind of marker"
                value={kinds.filter((k) => !hidden.set.has(k.id)).map((k) => k.id)}
                onValueChange={(value) => {
                  // A hidden kind with no markers now stays hidden for when it has some again.
                  const off = [...[...hidden.set].filter((id) => !counts.has(id)), ...kinds.filter((k) => !value.includes(k.id)).map((k) => k.id)];
                  setParams({ hide: off.join(",") || null });
                }}
              >
                {chips}
              </ToggleGroup>
            ) : (
              <ToggleGroup className={styles.kinds} data-part="map-kinds" aria-label="Pick out one kind of marker" value={picked === null ? [] : [picked]} onValueChange={(value) => setParams({ pick: (value[0] as string | undefined) ?? null })}>
                {chips}
              </ToggleGroup>
            ))}
          {map.note && (
            <p className={styles.note} data-part="map-note">
              {map.note}
            </p>
          )}
        </div>
      </div>
    </div>
  );
});
