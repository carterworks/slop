import "./base.css";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { memo, useCallback, useId, useState } from "react";
import { Paned, Unseen, same, useWide } from "./pane";
import styles from "./quests.module.css";

export interface Objective {
  text: string;
  // The one the player is working on now.
  current?: boolean;
  done?: boolean;
  // Short words beside it, such as "Optional" or "Total 12".
  tags?: string[];
}

export interface Quest {
  // Stays the same across refreshes and lists, so what is open stays open.
  id: string;
  name: string;
  state?: "active" | "done" | "failed";
  tracked?: boolean;
  // Part of the game's main story, marked apart from the rest.
  main?: boolean;
  // What the player is doing now, under its name.
  line?: string;
  // A short word at the row's end, such as the kind of quest; a tracked quest says so instead.
  tag?: string;
  // How far along it is, as a count and a bar.
  progress?: { done: number; total: number };
  // What the row opens to; a quest without one does not open.
  detail?: { about?: string; objectives?: Objective[]; text?: string[] };
}

export interface QuestGroup {
  name?: string;
  quests: Quest[];
}

export interface QuestList {
  name: string;
  groups: QuestGroup[];
  // The sentence when the list has nothing in it.
  empty?: string;
}

export interface QuestsDescription {
  // With more than one, the player picks which to see, each shown with its count.
  lists: QuestList[];
}

const OUTCOME = { done: "completed", failed: "failed" } as const;

function Detail({ quest, id }: { quest: Quest; id: string }) {
  const { about, objectives = [], text = [] } = quest.detail!;
  return (
    <section id={id} className={styles.detail} data-part="quest-detail" aria-label={quest.name}>
      <h3 data-part="quest-detail-name">{quest.name}</h3>
      {about && <p data-part="quest-about">{about}</p>}
      {objectives.length > 0 && (
        <ul className={styles.objectives} data-part="objectives">
          {objectives.map((o, i) => (
            <li key={i} className={styles.objective} data-part="objective" data-current={o.current || undefined} data-done={o.done || undefined} data-box>
              {o.current && <Unseen>Now: </Unseen>}
              {o.done && <Unseen>Done: </Unseen>}
              <span className={styles.objectiveText}>{o.text}</span>
              {o.tags?.map((t) => (
                <span key={t} data-part="objective-tag">
                  {t}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
      {text.map((p, i) => (
        <p key={i} data-part="quest-text">
          {p}
        </p>
      ))}
    </section>
  );
}

interface RowProps {
  quest: Quest;
  open: boolean;
  below: boolean;
  detailId: string;
  toggle(id: string): void;
}

// A row draws again only when its own quest changed, so a long log costs little to refresh.
const Row = memo(
  function Row({ quest, open, below, detailId, toggle }: RowProps) {
    const { progress } = quest;
    const state = quest.state ?? "active";
    const inside = (
      <>
        <span className={styles.mark} data-part="quest-mark" aria-hidden="true" />
        <span className={styles.text}>
          <span data-part="quest-name">{quest.name}</span>
          {state !== "active" && <Unseen>, {OUTCOME[state]}</Unseen>}
          {quest.line && <span data-part="quest-line">{quest.line}</span>}
        </span>
        <span className={styles.end}>
          {(quest.tracked || quest.tag) && (
            <span className={styles.tag} data-part="quest-tag" data-tracking={quest.tracked || undefined}>
              {quest.tracked ? "Tracking" : quest.tag}
            </span>
          )}
          {progress && (
            <span className={styles.count} data-part="quest-count">
              <span aria-hidden="true">
                {Math.min(progress.done, progress.total).toLocaleString("en")} / {progress.total.toLocaleString("en")}
              </span>
              <Unseen>
                {Math.min(progress.done, progress.total).toLocaleString("en")} of {progress.total.toLocaleString("en")}
              </Unseen>
            </span>
          )}
        </span>
        {progress && <span className={styles.bar} data-part="bar" aria-hidden="true" style={{ "--frame-done": `${progress.total ? (100 * Math.min(progress.done, progress.total)) / progress.total : 0}%` } as Record<string, string>} />}
      </>
    );
    const attributes = { "data-part": "quest-row", "data-state": state, "data-tracked": quest.tracked || undefined, "data-main": quest.main || undefined, "data-box": true };
    return (
      <li data-part="quest">
        {quest.detail ? (
          <button type="button" className={styles.row} {...attributes} aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={() => toggle(quest.id)}>
            {inside}
          </button>
        ) : (
          <div className={styles.row} {...attributes}>
            {inside}
          </div>
        )}
        {open && below && <Detail quest={quest} id={detailId} />}
      </li>
    );
  },
  (a, b) => a.open === b.open && a.below === b.below && a.detailId === b.detailId && same(a.quest, b.quest),
);

// A quest log: lists the player picks between, groups of quests, and a quest that opens to its
// objectives and text, under its row on a phone and in a pane beside the list when wide.
export function QuestsPart({ quests }: { quests: QuestsDescription }) {
  const wide = useWide();
  const detailId = useId();
  const all = quests.lists.flatMap((l) => l.groups.flatMap((g) => g.quests));
  // The tracked quest is open at first.
  const [opened, setOpened] = useState(() => all.find((q) => q.tracked && q.detail)?.id ?? null);
  const toggle = useCallback((id: string) => setOpened((was) => (was === id ? null : id)), []);
  const [chosen, setChosen] = useState(quests.lists[0]?.name);
  const list = quests.lists.find((l) => l.name === chosen) ?? quests.lists[0];
  const count = (l: QuestList) => l.groups.reduce((sum, g) => sum + g.quests.length, 0);
  const open = list?.groups.flatMap((g) => g.quests).find((q) => q.id === opened && q.detail);
  // A log where nothing opens, such as a list of challenges, takes the width a pane would.
  const paned = wide && all.some((q) => q.detail);

  return (
    <Paned part="quests" pane={paned ? open ? <Detail key={open.id} quest={open} id={detailId} /> : <p data-part="pane-hint">Choose a quest to read it here.</p> : undefined}>
      {quests.lists.length > 1 && (
        <ToggleGroup className={styles.lists} data-part="quest-lists" aria-label="Show quests" value={list ? [list.name] : []} onValueChange={(value) => value[0] !== undefined && setChosen(value[0] as string)}>
          {quests.lists.map((l) => (
            <Toggle key={l.name} value={l.name} className={styles.list} data-part="quest-list" data-box>
              <b>{count(l)}</b> {l.name}
            </Toggle>
          ))}
        </ToggleGroup>
      )}
      {list && count(list) === 0 && <p data-part="quests-empty">{list.empty ?? "Nothing here."}</p>}
      {list?.groups
        .filter((g) => g.quests.length > 0)
        .map((g, i) => (
          <section key={g.name ?? i} className={styles.group} data-part="quest-group" aria-label={g.name}>
            {g.name && <h2>{g.name}</h2>}
            <ul className={styles.rows}>
              {g.quests.map((q) => (
                <Row key={q.id} quest={q} open={q.id === opened} below={!wide} detailId={detailId} toggle={toggle} />
              ))}
            </ul>
          </section>
        ))}
    </Paned>
  );
}
