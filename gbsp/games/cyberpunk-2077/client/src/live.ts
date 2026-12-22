import type { Doc } from "@gbsp/frame";
import type { Reply } from "./types";

export interface Point {
  x: number;
  y: number;
  z?: number;
}

export interface Player extends Point {
  heading?: number;
}

export interface Tracked {
  quest: string;
  objective: string;
  current?: number;
  total?: number;
  targets: Point[];
}

export interface Live {
  player: Player | null;
  tracked: Tracked | null;
  waypoint: Point | null;
}

// The adapter writes once a second; a few missed writes are a slow frame or a loading screen, not a closed game.
const FRESH_MS = 10_000;

export const fresh = (doc: Doc<Reply>) => doc.modified !== undefined && Date.now() - Date.parse(doc.modified) < FRESH_MS;

const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const fields = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);

function point(v: unknown): Point | null {
  const o = fields(v);
  const x = finite(o?.x);
  const y = finite(o?.y);
  if (x === undefined || y === undefined) return null;
  const z = finite(o?.z);
  return z === undefined ? { x, y } : { x, y, z };
}

function player(v: unknown): Player | null {
  const at = point(v);
  const heading = finite(fields(v)?.heading);
  return at && heading !== undefined ? { ...at, heading } : at;
}

function tracked(v: unknown): Tracked | null {
  const o = fields(v);
  if (!o) return null;
  const quest = text(o.quest);
  const objective = text(o.objective);
  if (!quest && !objective) return null;
  const current = finite(o.current);
  const total = finite(o.total);
  const targets = Array.isArray(o.targets) ? o.targets.map(point).filter((p) => p !== null) : [];
  return { quest, objective, ...(current !== undefined && total ? { current, total } : {}), targets };
}

const parse = (v: unknown): Live => ({ player: player(fields(v)?.player), tracked: tracked(fields(v)?.tracked), waypoint: point(fields(v)?.waypoint) });

export const liveOf = (doc: Doc<Reply>) => (fresh(doc) ? parse(doc.body.live) : null);

export function distance(a: Point, b: Point): number {
  const dz = a.z !== undefined && b.z !== undefined ? a.z - b.z : 0;
  return Math.hypot(a.x - b.x, a.y - b.y, dz);
}
