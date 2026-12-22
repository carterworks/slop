import "@fontsource/barlow-condensed/latin-500.css";
import "@fontsource/barlow-condensed/latin-700.css";
import { Frame, Nothing, type Now } from "@gbsp/frame";
import { CharacterPart, type Trait } from "@gbsp/frame/character";
import { InventoryPart } from "@gbsp/frame/inventory";
import { QuestsPart } from "@gbsp/frame/quests";
import { createRoot } from "react-dom/client";
import "./style.css";

interface Class {
  name: string;
  level: number;
  promotions: number;
  xp: number;
  xpForNext: number;
  lastPlayed: boolean;
}

interface Challenge {
  text: string;
  done: number;
  of: number;
  xp: number;
  scrip: number;
}

interface Season {
  name: string;
  number: number;
  level: number;
  levels: number;
  xp: number;
  xpForNext: number;
  scrip: number;
  challenges: Challenge[];
}

interface Resource {
  name: string;
  amount: number;
  crafting: boolean;
  color?: string;
}

interface Progress {
  saved: string;
  playTime: number;
  credits: number;
  perkPoints: number;
  classes: Class[];
  season: Season | null;
  seasonUnavailable?: string;
  resources: Resource[];
  unnamed: number;
}

const n = (value: number) => value.toLocaleString("en");
const plural = (value: number, one: string) => `${n(value)} ${value === 1 ? one : `${one}s`}`;
const xp = (into: number, next: number, top: string) => ({ done: into, total: next, label: next > 0 ? `${n(into)} / ${n(next)} XP` : top });
const seasonName = (s: Season) => `Season ${String(s.number).padStart(2, "0")}`;

function played(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m played`;
}

function QuestsView({ reply: { season, seasonUnavailable } }: Now<Progress>) {
  if (!season) return <Nothing>{seasonUnavailable ? `The season cannot be shown: ${seasonUnavailable}.` : "This save holds no season progress."}</Nothing>;
  const name = `${seasonName(season)}: ${season.name}`;
  const quests = season.challenges.map((c, i) => {
    const complete = c.of > 0 && c.done >= c.of;
    const reward = [complete && "Complete", c.xp > 0 && `${n(c.xp)} XP`, c.scrip > 0 && `${n(c.scrip)} scrip`].filter(Boolean).join(" · ");
    return { id: `${i} ${c.text}`, name: c.text, state: complete ? ("done" as const) : undefined, line: reward, progress: { done: c.done, total: c.of } };
  });
  return <QuestsPart quests={{ lists: [{ name: "Challenges", groups: [{ name, quests }], empty: `${name} has no challenges in this save.` }] }} />;
}

function CharacterView({ reply: { classes, season } }: Now<Progress>) {
  const traits: Trait[] = classes.map((c) => ({
    id: c.name,
    name: c.name,
    value: c.level,
    valueName: "level",
    progress: xp(c.xp, c.xpForNext, "Max level, ready for promotion"),
    note: plural(c.promotions, "promotion"),
    tag: c.lastPlayed ? "Last played" : undefined,
  }));
  if (season) traits.push({ id: "season", name: seasonName(season), value: season.level, valueName: "level", max: season.levels, progress: xp(season.xp, season.xpForNext, "Top level reached") });
  return <CharacterPart character={{ traits }} />;
}

function InventoryView({ reply }: Now<Progress>) {
  const headline = [
    { name: "Credits", value: n(reply.credits) },
    { name: "Perk points", value: n(reply.perkPoints) },
    ...(reply.season ? [{ name: "Scrip", value: n(reply.season.scrip) }] : []),
  ];
  const things = reply.resources.map((r) => ({ name: r.name, count: r.amount, icon: <span data-swatch style={r.color ? { background: r.color } : undefined} /> }));
  const note = reply.unnamed > 0 ? `${plural(reply.unnamed, "item")} in the save could not be named from the game's data.` : undefined;
  return <InventoryPart inventory={{ headline, sections: [{ name: "Resources", things, note }] }} />;
}

createRoot(document.getElementById("frame")!).render(
  <Frame<Progress>
    id="deep-rock-galactic"
    name="Deep Rock Galactic"
    document="progress"
    poll={30_000}
    saves={({ saved }) => ({ saves: [{ id: "save", name: "", time: saved }] })}
    summary={({ playTime }) => played(playTime)}
    views={[
      { name: "Quests", show: QuestsView },
      { name: "Character", show: CharacterView },
      { name: "Inventory", show: InventoryView },
    ]}
  />,
);
