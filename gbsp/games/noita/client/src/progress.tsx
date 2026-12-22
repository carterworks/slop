import { ago, get, HubError, Nothing } from "@gbsp/frame";
import { CollectionsPart, type Collection, type Member } from "@gbsp/frame/collections";
import { useSyncExternalStore } from "react";
import { percent } from "./format";
import type { Entry, Progress, ProgressSpell, SpellType } from "./types";

export interface Known {
  progress: Progress;
  spells: Map<string, ProgressSpell>;
  perks: Map<string, Entry>;
  type(spell: ProgressSpell): SpellType | undefined;
}

// The hub builds every image as a PNG data URL; anything else is dropped before it can reach an
// img src or a CSS url().
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const png = (url?: string) => (url && PNG.test(url) ? url : undefined);

function know(body: Progress): Known {
  const spells = (body.spells ?? []).map((s) => ({ ...s, icon: png(s.icon) }));
  const perks = (body.perks ?? []).map((p) => ({ ...p, icon: png(p.icon) }));
  const types = (body.spellTypes ?? []).map((t) => ({ ...t, frame: png(t.frame) }));
  return {
    progress: { ...body, spells, perks, spellTypes: types },
    spells: new Map(spells.map((s) => [s.id, s])),
    perks: new Map(perks.map((p) => [p.id, p])),
    type: (spell) => types[spell.type],
  };
}

// One copy for every view, read once a minute rather than at the frame's refresh: the document is
// large, and changes only when the player discovers something.
let progress: { known?: Known; problem?: string } = {};
const listeners = new Set<() => void>();
let reading = false;
let timer: ReturnType<typeof setInterval> | undefined;

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
const problem = (e: unknown) =>
  e instanceof HubError ? (e.status === 503 ? `The hub cannot read Noita right now: ${sentence(e.message)}` : `The hub says: ${sentence(e.message)}`) : "Cannot reach the hub to read what you have discovered.";

async function read() {
  if (reading || document.visibilityState !== "visible") return;
  reading = true;
  try {
    progress = { known: know(await get<Progress>("progress")) };
  } catch (e) {
    progress = { ...progress, problem: problem(e) };
  }
  reading = false;
  listeners.forEach((changed) => changed());
}

function subscribe(changed: () => void) {
  listeners.add(changed);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", read);
    timer = setInterval(read, 60_000);
    void read();
  }
  return () => {
    listeners.delete(changed);
    if (listeners.size) return;
    document.removeEventListener("visibilitychange", read);
    clearInterval(timer);
  };
}

export const useProgress = () => useSyncExternalStore(subscribe, () => progress);

// A spell or perk as the game draws it: its icon on its type's frame, with the uses left in one
// corner and the mana drain in the other.
export function Face({ name, icon, frame, corner, drain, art }: { name: string; icon?: string; frame?: string; corner?: string; drain?: string; art?: boolean }) {
  return (
    <span className={art ? "face art" : "face"} style={frame ? { backgroundImage: `url("${frame}")` } : undefined}>
      {icon ? <img className="icon" src={icon} alt="" /> : <span className="bare">{name}</span>}
      {corner && <span className="corner">{corner}</span>}
      {drain && <span className="drain">{drain}</span>}
    </span>
  );
}

export function spellDetail(spell: ProgressSpell, known: Known, facts: { name: string; value: string }[] = []) {
  const type = known.type(spell);
  return {
    name: spell.name,
    text: spell.description,
    facts: [...(type?.name ? [{ name: "Type", value: type.name }] : []), ...facts],
    picture: (spell.icon || type?.frame) && <Face name={spell.name} icon={spell.icon} frame={type?.frame} art />,
  };
}

function collection(name: string, entries: Entry[], unlisted: number, member: (e: Entry) => Member): Collection {
  const found = entries.filter((e) => e.discovered).length;
  return {
    name,
    found,
    total: entries.length,
    value: `${percent(found, entries.length)} · ${found} / ${entries.length}`,
    open: true,
    grid: true,
    // An undiscovered slot is left empty: the game reveals nothing about it, so neither does the page.
    members: entries.map((e) => (e.discovered ? member(e) : { found: false })),
    note: unlisted ? `${unlisted} more discovered that the game's list does not hold, such as from mods, not shown.` : undefined,
  };
}

export function CollectionsView() {
  const { known, problem } = useProgress();
  if (!known) return problem ? <Nothing>{problem}</Nothing> : null;
  const { titles, unlisted, unnamed, updated, perks, spells } = known.progress;
  const note = [problem && `Showing what was last read. ${problem}`, updated && `Last discovery ${ago(updated)}.`, unnamed && `${unnamed} more in the game's lists have no name in its language and are not shown.`].filter(Boolean).join(" ");
  if (!perks?.length && !spells?.length) return <Nothing>Noita's lists of spells and perks are empty.</Nothing>;
  return (
    <CollectionsPart
      collections={{
        note: note || undefined,
        sections: [
          {
            items: [
              collection(titles.perks || "Perks", perks ?? [], unlisted.perks, (p) => ({
                name: p.name,
                found: true,
                icon: <Face name={p.name} icon={p.icon} />,
                detail: { name: p.name, text: p.description, picture: p.icon && <Face name={p.name} icon={p.icon} art /> },
              })),
            ],
          },
          {
            items: [
              collection(titles.spells || "Spells", spells ?? [], unlisted.spells, (s) => ({
                name: s.name,
                found: true,
                icon: <Face name={s.name} icon={s.icon} frame={known.type(s as ProgressSpell)?.frame} />,
                detail: spellDetail(s as ProgressSpell, known),
              })),
            ],
          },
        ],
      }}
    />
  );
}
