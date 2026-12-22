import { Frame, Nothing, ago, param, useGet, useLatest, type Doc, type Now } from "@gbsp/frame";
import { MapPart, type Coordinates, type Kind, type MapDescription, type Marker, type Point, type Tiles } from "@gbsp/frame/map";
import { useMemo } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { INK, KINDS, RED, YELLOW } from "./paint";
import type { GameCoordinates, MapInfo, Mover, Reply, SaveRef, Saved } from "./types";

// The adapter writes about once a second, so a state file older than this is the game stopped.
const FRESH_MS = 5000;

const fresh = (doc: Doc<Reply>) => !!doc.modified && Date.now() - Date.parse(doc.modified) < FRESH_MS;
const newer = (doc: Doc<Reply>, save: SaveRef | null | undefined) => !!doc.modified && (!save || Date.parse(doc.modified) > Date.parse(save.time));
// The frame's choice of save: the one in the fragment while it is listed, else the newest.
const shownSave = (reply: Reply) => reply.saved?.saves.find((s) => s.name === param("save")) ?? reply.saved?.save;

// Masks can exceed 32 bits, so no bitwise operators.
const bit = (mask: number | undefined, i: number) => Math.floor((mask || 0) / 2 ** i) % 2 === 1;
const degrees = (yaw: number) => (yaw * 180) / Math.PI;
const puzzleName = (name: string) => name.replace(/^gourd/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2");

// The game's own coordinates, as its GPS device and signs write them. The map's y is the world's
// -z. A typed coordinate is put in the middle of its square metre.
const ownCoordinates = new WeakMap<GameCoordinates, Coordinates>();
function coordinatesOf(g: GameCoordinates | null): Coordinates | undefined {
  if (!g) return undefined;
  let c = ownCoordinates.get(g);
  if (c) return c;
  const [cos, sin] = [Math.cos((g.north * Math.PI) / 180), Math.sin((g.north * Math.PI) / 180)];
  c = {
    axes: ["Z", "X"],
    separator: g.separator,
    show: (x, y) => {
      const z = -y;
      return [String(g.zAt + Math.floor(x * sin - z * cos)), String(g.xAt + Math.floor(x * cos + z * sin))];
    },
    read: (values) => {
      const [Z, X] = values.map((v) => (/^-?\d+$/.test(v) ? Number(v) : NaN));
      if (!Number.isFinite(Z) || !Number.isFinite(X)) return null;
      const [east, north] = [X! - g.xAt + 0.5, -(Z! - g.zAt + 0.5)];
      return { x: east * cos - north * sin, y: -(east * sin + north * cos) };
    },
    unit: "m",
  };
  ownCoordinates.set(g, c);
  return c;
}

async function islandTile(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return `data:image/png;base64,${(await res.json()).png}`;
}

// The adapter's map is the island as the game draws it, so it wins whenever it is there.
const ground = (map: MapInfo, live: boolean): Tiles => ({
  tile: live ? (z, x, y) => `tiles/${map.version}/${z}/${x}/${y}` : (z, x, y) => `island-tile?v=${encodeURIComponent(map.version)}&z=${z}&x=${x}&y=${y}`,
  image: live ? undefined : islandTile,
  tileSize: 256,
  maxZoom: map.maxZoom,
  left: map.minX,
  top: -(map.minZ + map.size),
  size: map.size,
});

// The hub sends no ids, only names, which may be empty or shared, so a mover is keyed by its name
// and how many of the same kind and name come before it.
function keyed<M extends Mover>(kind: string, movers: M[]) {
  const seen = new Map<string, number>();
  return movers.map((m) => {
    const name = `${kind}:${m.name ?? ""}`;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return { m, id: `${name}#${n}` };
  });
}

// The way the player walked since the page opened.
const trail: Point[] = [];
function walked(me: Point | undefined) {
  const last = trail.at(-1);
  if (me && (!last || Math.hypot(last.x - me.x, last.y - me.y) > 3)) trail.push(me);
  if (trail.length > 4000) trail.shift();
  return trail.slice();
}

function describe(reply: Reply, saved: Saved | undefined, fromLive: boolean, stale: boolean, path: Point[]): MapDescription | null {
  const { state } = reply;
  const puzzles = fromLive ? (reply.puzzles ?? []).map((p, i) => ({ ...p, solved: bit(state.solvedPuzzles, i) })) : (saved?.puzzles ?? []);
  const stations = fromLive ? (reply.stations ?? []).map((s, i) => ({ ...s, unlocked: bit(state.unlockedStations, i) })) : (saved?.stations ?? []);
  const me = state.players.find((p) => p.local);
  const others = keyed("player", state.players.filter((p) => !p.local));
  const solved = puzzles.filter((p) => p.solved).length;
  const unlocked = stations.filter((s) => s.unlocked).length;
  const kinds: Kind[] = [KINDS.left, { ...KINDS.solved, count: `${solved} of ${puzzles.length}` }, { ...KINDS.unlocked, count: `${unlocked} of ${stations.length}` }, KINDS.locked, KINDS.player, KINDS.train];
  const markers: Marker[] = [
    ...puzzles.map((p) => ({ x: p.x, y: -p.z, kind: p.solved ? "solved" : "left", label: puzzleName(p.name), colour: p.variant ? RED : undefined })),
    ...stations.map((s) => ({ x: s.x, y: -s.z, kind: s.unlocked ? "unlocked" : "locked", label: s.unlocked ? s.name : `${s.name} (locked)`, colour: s.color })),
    ...keyed("train", state.trains ?? []).map(({ m, id }) => ({ x: m.x, y: -m.z, kind: "train", id, heading: degrees(m.yaw), label: "Train" })),
    ...others.map(({ m, id }) => ({ x: m.x, y: -m.z, kind: "player", id, heading: degrees(m.yaw), label: m.name, colour: m.color })),
  ];
  const unplaced = fromLive ? 0 : (saved?.unplaced ?? 0);
  const note = [
    unplaced === 1 ? "1 solved puzzle isn't on the game's map." : unplaced ? `${unplaced} solved puzzles aren't on the game's map.` : "",
    !fromLive && saved && !saved.save ? "No save yet: everything is still to find." : "",
  ].filter(Boolean);
  const map = state.map ?? reply.saved?.map;
  if (!map) return null;
  return {
    key: "island",
    ground: ground(map, !!state.map),
    kinds,
    markers,
    legend: "show",
    closeUp: 1.5,
    coordinates: coordinatesOf(reply.saved?.coordinates ?? null),
    here: me && { x: me.x, y: -me.z, heading: degrees(me.yaw), colour: me.color || YELLOW, name: "you", live: true, readout: stale ? "Was at" : "You" },
    places: others.map(({ m }) => ({ name: m.name || "Player", x: m.x, y: -m.z })),
    paths: [{ points: path, colour: YELLOW, edge: INK, dashed: true }],
    label: `Map of the island: ${solved} of ${puzzles.length} puzzles solved, ${unlocked} of ${stations.length} radio stations unlocked`,
    note: note.join(" ") || undefined,
  };
}

function MapView({ reply, save }: Now<Reply>) {
  const latest = useLatest<Reply>();
  // A save other than the newest is fetched on its own, again only when it is saved again.
  const other = save && save.id !== reply.saved?.save?.name ? save : undefined;
  const fetched = useGet<Saved>(other ? `saved?save=${encodeURIComponent(other.id)}` : null, other ? `${other.id} ${other.time}` : null);
  const saved = other ? fetched : reply.saved;
  // Both lists come from whichever tier wrote last, the adapter's state or the save shown.
  const fromLive = !!reply.puzzles?.length && newer(latest, saved?.save);
  const stale = !fresh(latest);
  const me = reply.state.players.find((p) => p.local);
  const path = useMemo(() => walked(me && { x: me.x, y: -me.z }), [reply.state]);
  const map = useMemo(() => describe(reply, saved, fromLive, stale, path), [reply, saved, fromLive, stale, path]);
  return (
    <>
      {reply.state.rendering && <Nothing>Drawing the map…</Nothing>}
      {!stale && !me && <Nothing>Waiting for you to enter the world…</Nothing>}
      {map && <MapPart map={map} />}
    </>
  );
}

// A save's age in the list, kept current while the list is open.
function SaveRow({ save }: { save: SaveRef }) {
  useLatest();
  return (
    <>
      {save.name}
      <small className="when">{ago(save.time)}</small>
    </>
  );
}

const how = (
  <>
    <p>With the adapter, the map shows where you, the other players and the trains are, about once a second.</p>
    <p>
      On the gaming PC, <code>gbsp adapter</code> says what is left to do, and <code>gbsp adapter install big-walk</code> places it. Once it is installed, start the game and enter the world.
    </p>
  </>
);

createRoot(document.getElementById("frame")!).render(
  <Frame<Reply>
    id="big-walk"
    name="Big Walk"
    document={["state", "puzzles", "stations", "saved"]}
    events
    saves={({ saved }) => (saved ? { last: saved.save?.name, saves: saved.saves.map((s) => ({ id: s.name, name: s.name, time: s.time, row: <SaveRow save={s} /> })) } : { saves: [] })}
    live={{ on: (reply, doc) => fresh(doc) && newer(doc, shownSave(reply)), offer: "Follow along live", how }}
    summary={(_, __, doc) => (doc.savesOnly ? "Kept to your saves: no live position" : null)}
    views={[{ name: "Map", show: MapView }]}
  />,
);
