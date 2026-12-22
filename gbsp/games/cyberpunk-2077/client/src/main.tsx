import "@fontsource/rajdhani/latin-500.css";
import "@fontsource/rajdhani/latin-ext-500.css";
import "@fontsource/rajdhani/latin-600.css";
import "@fontsource/rajdhani/latin-ext-600.css";
import "@fontsource/rajdhani/latin-700.css";
import "@fontsource/rajdhani/latin-ext-700.css";
import { ago, Frame, Nothing, useGet, type Doc, type Now, type Save } from "@gbsp/frame";
import { CharacterPart } from "@gbsp/frame/character";
import { QuestsPart } from "@gbsp/frame/quests";
import { useMemo } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { build } from "./build";
import { level, spaced } from "./format";
import { journal } from "./journal";
import { distance, fresh, liveOf } from "./live";
import { MapView } from "./map";
import type { CharacterReply, QuestsReply, Reply } from "./types";

function saves({ playthroughs: { playthroughs } = { playthroughs: [] } }: Reply): { saves: Save[]; last?: string } {
  const many = playthroughs.length > 1;
  const saves = playthroughs.flatMap((p, i) =>
    p.saves.map((s): Save => {
      const about = [many && `Playthrough ${i + 1}`, `${spaced(s.lifePath)}, level ${level(s)}`, s.location].filter(Boolean).join(" · ");
      return {
        id: s.folder,
        name: s.folder,
        time: s.time,
        row: (
          <>
            <span className="save-folder">{s.folder}</span>
            <span className="save-about">{about}</span>
            <span className="save-when">{ago(s.time)}</span>
          </>
        ),
        label: `${s.folder}, ${about}, ${ago(s.time)}`,
      };
    }),
  );
  const newest = saves.reduce<Save | undefined>((a, b) => (a && Date.parse(a.time!) >= Date.parse(b.time!) ? a : b), undefined);
  return { saves, last: newest?.id };
}

function summary(_: Reply, __: Save | undefined, doc: Doc<Reply>) {
  const live = liveOf(doc);
  if (!live) return null;
  const { tracked, player } = live;
  const nearest = player && tracked?.targets.length ? Math.min(...tracked.targets.map((t) => distance(player, t))) : null;
  return (
    <>
      {tracked?.quest && <span className="live-quest">{tracked.quest}</span>}
      {tracked && (tracked.objective || tracked.total) && (
        <span className="live-objective">
          {tracked.objective}
          {tracked.total ? (
            <span className="pill">
              {tracked.current} / {tracked.total}
            </span>
          ) : null}
        </span>
      )}
      {nearest !== null && <span className="live-distance">{Math.round(nearest).toLocaleString("en")} m</span>}
      {!player && <span className="last-seen">At a menu or loading, not in Night City</span>}
    </>
  );
}

const query = (doc: string, save: Save) => `${doc}?save=${encodeURIComponent(save.id)}`;

function QuestsView({ reply: { playthroughs }, save }: Now<Reply>) {
  const reply = useGet<QuestsReply>(save ? query("quests", save) : null, save && `${save.id} ${save.time}`);
  const quests = useMemo(() => reply && journal(reply.quests), [reply]);
  // While the saves cannot be read, the frame's notice says why.
  if (!save) return playthroughs ? <Nothing>There are no saves yet.</Nothing> : null;
  return quests ? <QuestsPart quests={quests} /> : null;
}

function CharacterView({ reply: { playthroughs }, save }: Now<Reply>) {
  const reply = useGet<CharacterReply>(save ? query("character", save) : null, save && `${save.id} ${save.time}`);
  const character = useMemo(() => reply && build(reply), [reply]);
  if (!save) return playthroughs ? <Nothing>There are no saves yet.</Nothing> : null;
  return character ? <CharacterPart character={character} /> : null;
}

createRoot(document.getElementById("frame")!).render(
  <Frame<Reply>
    id="cyberpunk-2077"
    name="Cyberpunk 2077"
    document={["playthroughs", "live"]}
    events
    saves={saves}
    live={{
      on: (_, doc) => fresh(doc),
      offer: "Follow V live as you play",
      how: (
        <p>
          With GBSP's adapter, the map shows V's position and heading as you play, the tracked objective and where it leads, and your map pin, and every view shows the tracked objective. Install Cyber Engine Tweaks, then run <code>gbsp adapter install cyberpunk-2077</code> on the gaming PC. On Linux, also set the launch option that <code>gbsp adapter</code> names.
        </p>
      ),
    }}
    summary={summary}
    views={[
      { name: "Quests", show: QuestsView },
      { name: "Character", show: CharacterView },
      { name: "Map", show: MapView },
    ]}
  />,
);
