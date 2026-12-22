import { ago, Frame, Nothing, useGet, type Doc, type Now, type Save } from "@gbsp/frame";
import { linksView } from "@gbsp/frame/links";
import { MapPart, type Kind, type MapDescription } from "@gbsp/frame/map";
import { QuestsPart, type Quest as QuestRow, type QuestsDescription } from "@gbsp/frame/quests";
import { useMemo } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import type { MapInfo, Mover, Quest, QuestsReply, Reply } from "./types";

// The adapter writes about once a second, so a state file older than this is the game stopped.
const FRESH_MS = 5000;
const fresh = (doc: Doc<Reply>) => !!doc.modified && Date.now() - Date.parse(doc.modified) < FRESH_MS;

// Arithmetic rather than bitwise operators, which wrap at 32 bits; a JSON number is exact to 53.
const reached = (found: number, place: number) => Math.floor(found / 2 ** place) % 2 === 1;

const ACCENT = "#ff8a3d";
const WHITE = "#ffffff";
const INK = "#12171c";

function ring(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.beginPath();
  ctx.arc(x, y, size / 2.5, 0, 2 * Math.PI);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.lineWidth = size / 6;
  ctx.strokeStyle = WHITE;
  ctx.stroke();
}

function square(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.fillStyle = WHITE;
  ctx.fillRect(x - size / 2.5, y - size / 2.5, size / 1.25, size / 1.25);
  ctx.lineWidth = size / 8;
  ctx.strokeStyle = INK;
  ctx.strokeRect(x - size / 2.5, y - size / 2.5, size / 1.25, size / 1.25);
}

const UNREACHED: Kind = { id: "unreached", name: "Places not reached yet", colour: INK, paint: ring };
const PLAYER: Kind = { id: "player", name: "Other players", colour: WHITE };
const FERRY: Kind = { id: "ferry", name: "Ferry", colour: WHITE, paint: square };

// The hub sends no ids. The nth mover of a name is the steadiest key there is: the list is in the
// game's order, so only movers of the same name can swap when one leaves.
function ids(kind: string, movers: Mover[]) {
  const seen = new Map<string, number>();
  return movers.map((m) => {
    const n = seen.get(m.name) ?? 0;
    seen.set(m.name, n + 1);
    return `${kind}:${m.name}:${n}`;
  });
}

function describe({ state, places = [] }: Reply, map: MapInfo): MapDescription {
  const me = state.players.find((p) => p.local);
  const others = state.players.filter((p) => !p.local);
  const [otherIds, ferryIds] = [ids("player", others), ids("ferry", state.vehicles)];
  const count = places.filter((_, i) => reached(state.found, i)).length;
  return {
    key: map.version,
    ground: {
      tile: (z, x, y) => `tiles/${encodeURIComponent(map.version)}/${z}/${x}/${y}`,
      tileSize: 256,
      maxZoom: map.maxZoom,
      left: map.minX,
      top: -map.maxZ,
      size: map.maxX - map.minX,
    },
    kinds: [{ id: "reached", name: "Places reached", colour: ACCENT, count: `${count} of ${places.length}` }, UNREACHED, PLAYER, FERRY],
    markers: [
      ...places.map((p, i) => ({ x: p.x, y: -p.z, kind: reached(state.found, i) ? "reached" : "unreached", label: p.name })),
      ...others.map((p, i) => ({ x: p.x, y: -p.z, kind: "player", label: p.name, heading: p.heading, id: otherIds[i] })),
      ...state.vehicles.map((v, i) => ({ x: v.x, y: -v.z, kind: "ferry", label: v.name, heading: v.heading, id: ferryIds[i] })),
    ],
    here: me && { x: me.x, y: -me.z, heading: me.heading, name: me.name, live: true },
    label: `Map of the town: ${count} of ${places.length} places reached`,
  };
}

function MapView({ reply, doc }: Now<Reply>) {
  const { map, rendering } = reply.state;
  const description = useMemo(() => map && describe(reply, map), [reply]);
  if (!description) {
    if (doc.savesOnly) return <Nothing>Kept to your saves: the map comes from the adapter.</Nothing>;
    return <Nothing>{rendering ? "The game is still drawing its map…" : "The map shows once the game runs with the adapter."}</Nothing>;
  }
  return <MapPart map={description} />;
}

function row(quest: Quest, state: QuestRow["state"]): QuestRow {
  const now = quest.objectives?.find((o) => o.tracked) ?? quest.objectives?.[0];
  return {
    id: quest.path,
    name: quest.title,
    state,
    tracked: quest.tracked,
    main: quest.type === "main",
    line: now?.text,
    detail: quest.objectives && {
      objectives: quest.objectives.map((o) => ({
        text: o.text,
        current: o.tracked,
        tags: [...(o.optional ? ["Optional"] : []), ...(o.counter ? [`Total ${o.counter}`] : [])],
      })),
    },
  };
}

function journal({ active, succeeded, failed }: QuestsReply["quests"]): QuestsDescription {
  const tracked = active.filter((q) => q.tracked);
  return {
    lists: [
      { name: "Active", groups: [{ quests: [...tracked, ...active.filter((q) => !q.tracked)].map((q) => row(q, "active")) }], empty: "No active quests in this save." },
      {
        name: "Finished",
        groups: [
          { name: "Completed", quests: succeeded.map((q) => row(q, "done")) },
          { name: "Failed", quests: failed.map((q) => row(q, "failed")) },
        ],
        empty: "No finished quests in this save.",
      },
    ],
  };
}

const languages = new Intl.DisplayNames(["en"], { type: "language" });
// The reader takes any tag that is safe in a file name, which is not always one Intl knows.
function languageName(tag: string) {
  try {
    return languages.of(tag) ?? tag;
  } catch {
    return tag;
  }
}

// Where the quests' names came from: a mod whose file was ignored has no quests here.
function Names({ language, ignored }: QuestsReply) {
  const files = ignored.map((f) => `${f.file} (${f.reason})`).join(", ");
  return (
    <p data-part="names">
      Quest names come from the game's data files, in {languageName(language)}.
      {ignored.length > 0 && ` ${ignored.length} mod ${ignored.length === 1 ? "file was" : "files were"} ignored: ${files}.`}
    </p>
  );
}

function QuestsView({ reply, save }: Now<Reply>) {
  // The newest save is asked for by no name, so the reader gives the one before while the game is
  // still writing it, or after a crash cut it short. Fetched again only when it is saved again.
  const newest = save?.id === savesOf(reply)[0]?.folder;
  const path = save ? (newest ? "quests" : `quests?save=${encodeURIComponent(save.id)}`) : null;
  const log = useGet<QuestsReply>(path, save && `${save.id} ${save.time}`);
  const quests = useMemo(() => log && journal(log.quests), [log]);
  // While the saves cannot be read, the frame's notice says why.
  if (!save) return reply.playthroughs ? <Nothing>There are no saves yet.</Nothing> : null;
  if (!log || !quests) return null;
  return (
    <>
      {log.save.folder !== save.id && <Nothing>{`The newest save cannot be read; these are the quests of ${log.save.name}, saved ${ago(log.save.time)}.`}</Nothing>}
      <QuestsPart quests={quests} />
      <Names {...log} />
    </>
  );
}

const savesOf = (reply: Reply) => (reply.playthroughs?.playthroughs ?? []).flatMap((p) => p.saves.map((s) => ({ ...s, playthrough: p.id })));

function saves(reply: Reply): { saves: Save[]; last?: string } {
  const many = (reply.playthroughs?.playthroughs.length ?? 0) > 1;
  return {
    // The reader lists the newest playthrough and save first.
    last: savesOf(reply)[0]?.folder,
    saves: savesOf(reply).map((s) => ({
      id: s.folder,
      name: s.name,
      time: s.time,
      row: (
        <>
          {s.name}
          <small>{[`Level ${s.level}`, many && `playthrough ${s.playthrough}`, ago(s.time)].filter(Boolean).join(" · ")}</small>
        </>
      ),
    })),
  };
}

function summary(reply: Reply, save: Save | undefined) {
  const level = savesOf(reply).find((s) => s.folder === save?.id)?.level;
  return level ? `Level ${level}` : null;
}

const how = (
  <p>
    With the adapter, the map shows the courier, the other player and the ferry moving about the town, about once a second. On the gaming PC, <code>gbsp adapter</code> says what is left to do, and{" "}
    <code>gbsp adapter install demo</code> places it.
  </p>
);

createRoot(document.getElementById("frame")!).render(
  <Frame<Reply>
    id="demo"
    name="Harbour Courier"
    document={["state", "places", "playthroughs"]}
    events
    saves={saves}
    live={{ on: (_, doc) => fresh(doc), offer: "Follow the courier live", how }}
    summary={summary}
    views={[
      { name: "Map", show: MapView },
      { name: "Quests", show: QuestsView },
      linksView([
        {
          title: "Harbour Courier wiki",
          url: "https://example.com/harbour-courier/wiki",
          note: "Made up, as the game is: a real game links its fans' wiki here, and says whether the pages past the first give anything away.",
        },
      ]),
    ]}
  />,
);
