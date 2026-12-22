import { Nothing, useGet, useLatest, type Now } from "@gbsp/frame";
import { MapPart, type Kind, type MapDescription } from "@gbsp/frame/map";
import { useMemo } from "react";
import { currentObjective } from "./journal";
import { liveOf } from "./live";
import type { MapInfo, QuestsReply, Reply, Save } from "./types";

// The interface's yellow, which marks the tracked quest in the journal too.
const TARGET = "#ffd740";
const PIN = "#ff6158";
const OUTLINE = "rgba(2, 16, 31, 0.9)";

function outlined(ctx: CanvasRenderingContext2D, fill: string, width: number) {
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
}

const kinds: Kind[] = [
  {
    id: "target",
    name: "Objective",
    colour: TARGET,
    edge: true,
    paint(ctx, x, y, size) {
      const r = size * 0.7;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.closePath();
      ctx.shadowColor = TARGET;
      ctx.shadowBlur = size / 2;
      outlined(ctx, TARGET, size / 5);
      ctx.shadowBlur = 0;
    },
  },
  {
    id: "pin",
    name: "Your pin",
    colour: PIN,
    edge: true,
    paint(ctx, x, y, size) {
      const u = size / 16;
      ctx.beginPath();
      ctx.arc(x, y - 6 * u, 5 * u, Math.PI * 0.8, Math.PI * 2.2);
      ctx.lineTo(x, y);
      ctx.closePath();
      outlined(ctx, PIN, 2 * u);
      ctx.beginPath();
      ctx.arc(x, y - 6 * u, 2 * u, 0, Math.PI * 2);
      ctx.fillStyle = OUTLINE;
      ctx.fill();
    },
  },
];

const saveOf = (reply: Reply, id: string | undefined): Save | undefined => (reply.playthroughs?.playthroughs ?? []).flatMap((p) => p.saves).find((s) => s.folder === id);

export function MapView({ reply, save }: Now<Reply>) {
  const doc = useLatest<Reply>();
  const live = liveOf(doc);
  const saved = saveOf(reply, save?.id);
  // Asked again when the save changes, so a map drawn again after a game update is found.
  const info = useGet<MapInfo>("map", `map ${save?.time ?? ""}`);
  const log = useGet<QuestsReply>(save ? `quests?save=${encodeURIComponent(save.id)}` : null, save && `${save.id} ${save.time}`);

  const player = live?.player;
  const position = saved?.position.x || saved?.position.y ? saved.position : null;
  const here = player ? { x: player.x, y: -player.y, name: "V", live: true } : position && { x: position.x, y: -position.y, name: saved?.location ? `Saved at ${saved.location}` : "Saved here" };
  const tracked = log?.quests.active.find((q) => q.tracked);
  const objective = tracked && currentObjective(tracked);
  const markers = player ? [...(live.tracked?.targets ?? []).map((t) => ({ x: t.x, y: -t.y, kind: "target" })), ...(live.waypoint ? [{ x: live.waypoint.x, y: -live.waypoint.y, kind: "pin" }] : [])] : [];
  const note =
    live && !player
      ? "The game is at a menu or loading, not in Night City; the map marks where the last save was made."
      : !live && tracked
        ? `Tracking ${tracked.title}${objective ? `: ${objective.text}` : ""}`
        : undefined;
  const label = player ? "Map of Night City with V, live" : "Map of Night City with where the save was made";
  const shape = JSON.stringify([here, markers, note, label]);

  // The same object while nothing changed, so the part does not draw again each second.
  const map = useMemo((): MapDescription | null => {
    if (!info) return null;
    const ground = { tile: (z: number, x: number, y: number) => `tiles/${info.version}/${z}/${x}/${y}`, tileSize: info.tileSize, maxZoom: info.maxZoom, left: info.west, top: -info.north, size: info.size };
    // Street level, a level above the deepest tiles, as the game's own map opens.
    const closeUp = (info.tileSize * 2 ** (info.maxZoom - 1)) / info.size;
    return { ground, kinds, markers, here: here ?? undefined, label, note, key: info.version, closeUp };
  }, [info, shape]);

  // V live is drawn whether or not the saves can be read; the frame's notice says why they cannot.
  if (!save && !player) return reply.playthroughs ? <Nothing>There are no saves yet.</Nothing> : null;
  if (!map) return null;
  const heading = player?.heading;
  return (
    <div data-live={player ? "" : undefined} style={heading === undefined ? undefined : ({ "--heading": `${heading}deg` } as Record<string, string>)} data-heading={heading === undefined ? undefined : ""}>
      <MapPart map={map} />
    </div>
  );
}
