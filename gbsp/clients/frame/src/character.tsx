import "./base.css";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { memo, useCallback, useId, useState, type ReactNode } from "react";
import styles from "./character.module.css";
import { Paned, Unseen, same, useWide } from "./pane";

export interface Headline {
  // Names the number for a look, such as "perk-points", as data-id.
  id?: string;
  name: string;
  value: string;
}

export interface Perk {
  id: string;
  name: string;
  rank: number;
  max: number;
  state: "owned" | "open" | "locked";
  // A perk others hang off, drawn larger and with its rank.
  large?: boolean;
  // The perks that hang off this one.
  under?: Perk[];
  // For a perk between branches, which ones it joins, such as "Joins A and B".
  joins?: string;
  // What it opens to: a line such as "Owned", and what each rank gives.
  detail?: { about?: string; levels?: string[] };
}

// A rung of a tree, reached at a level of its trait. Not "tier": that is the glossary's word for
// the live and saves tiers, and the frame's data-part for them.
export interface Step {
  name?: string;
  // What it takes to reach, such as "Needs level 9".
  needs?: string;
  locked?: boolean;
  perks: Perk[];
}

export interface Trait {
  id: string;
  name: string;
  value?: number;
  // What the value is, such as "level", for a screen reader: the tile shows the number alone.
  valueName?: string;
  max?: number;
  // How far to the next level, as a bar, and in words under it, such as "1,200 / 3,000 XP". A full
  // bar, such as a top level reached with a total of 0, marks the trait data-done for a look.
  progress?: { done: number; total: number; label?: string };
  // A line under the value, such as "3 promotions".
  note?: string;
  // A word that marks it out, such as "Last played".
  tag?: string;
  // What hangs off it, shown when the player chooses it.
  tree?: { text?: string; steps: Step[] };
}

export interface Listing {
  // Also data-section, as a slug, for a look.
  name: string;
  // An icon drawn before the value, such as a perk's; a value such as a count, left out when there is none.
  rows: { name: string; value?: string; note?: string; icon?: ReactNode }[];
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export interface CharacterDescription {
  // Numbers glanced at first, such as the level and points not spent yet.
  headline?: Headline[];
  // A line about who the character is.
  about?: string;
  traits: Trait[];
  // The trait whose tree is shown at first.
  chosen?: string;
  // A sentence in place of the trees, such as why they cannot be shown.
  note?: string;
  lists?: Listing[];
}

const status = (perk: Perk) =>
  perk.state === "locked" ? ", locked" : perk.state === "open" ? ", not owned" : perk.max > 1 ? `, owned, rank ${perk.rank} of ${perk.max}` : ", owned";

const Rank = ({ perk }: { perk: Perk }) => (
  <span className={styles.rank} data-part="rank" aria-hidden="true">
    {perk.rank}/{perk.max}
  </span>
);

function Detail({ perk, id }: { perk: Perk; id: string }) {
  const { about, levels = [] } = perk.detail ?? {};
  return (
    <section id={id} className={styles.detail} data-part="perk-detail" data-state={perk.state} data-box aria-label={perk.name}>
      <div className={styles.detailHead} data-part="perk-detail-head">
        <h3>{perk.name}</h3>
        <Rank perk={perk} />
      </div>
      {about && <p data-part="perk-about">{about}</p>}
      {levels.length > 0 && (
        <ol className={styles.levels} data-part="levels">
          {levels.map((text, i) => (
            <li key={i} data-part="level" data-have={i < perk.rank || undefined}>
              <p data-part="level-name">
                Level <b>{i + 1}</b>
                {i < perk.rank && <Unseen>, owned</Unseen>}
              </p>
              <p data-part="level-text">{text}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

interface PerkProps {
  perk: Perk;
  open: boolean;
  below: boolean;
  detailId: string;
  toggle(id: string): void;
}

// A perk draws again only when it changed, so a refresh of a large tree costs little.
const PerkButton = memo(
  function PerkButton({ perk, open, below, detailId, toggle }: PerkProps) {
    return (
      <>
        <button
          type="button"
          className={styles.perk}
          data-part="perk"
          data-state={perk.state}
          data-large={perk.large || undefined}
          data-box
          aria-expanded={open}
          aria-controls={open ? detailId : undefined}
          onClick={() => toggle(perk.id)}
        >
          <span className={styles.perkName}>{perk.name}</span>
          <Unseen>{status(perk)}</Unseen>
          {perk.large && <Rank perk={perk} />}
        </button>
        {open && below && <Detail perk={perk} id={detailId} />}
      </>
    );
  },
  (a, b) => a.open === b.open && a.below === b.below && a.detailId === b.detailId && same(a.perk, b.perk),
);

function TraitFace({ trait }: { trait: Trait }) {
  return (
    <>
      <span data-part="trait-name">{trait.name}</span>
      {trait.value !== undefined && trait.valueName && <Unseen>, {trait.valueName} </Unseen>}
      {trait.value !== undefined && (
        <span className={styles.value} data-part="trait-value">
          {trait.value}
          {trait.max !== undefined && (
            <>
              <small aria-hidden="true">/{trait.max}</small>
              <Unseen> of {trait.max}</Unseen>
            </>
          )}
        </span>
      )}
      {trait.progress && (
        <span
          className={styles.bar}
          data-part="bar"
          aria-hidden="true"
          style={{ "--frame-done": `${trait.progress.total ? (100 * Math.min(trait.progress.done, trait.progress.total)) / trait.progress.total : 100}%` } as Record<string, string>}
        />
      )}
      {trait.progress?.label && <span data-part="trait-progress">{trait.progress.label}</span>}
      {trait.note && <span data-part="trait-note">{trait.note}</span>}
      {trait.tag && <span data-part="trait-tag">{trait.tag}</span>}
    </>
  );
}

// What a character is: headline numbers, traits with a value each, the tree of perks that hangs
// off the chosen trait, and lists such as skills. A perk opens under itself on a phone and in a
// pane beside the tree when wide.
export function CharacterPart({ character }: { character: CharacterDescription }) {
  const wide = useWide();
  const detailId = useId();
  const choosable = character.traits.filter((t) => t.tree);
  const [chosen, setChosen] = useState(character.chosen);
  const trait = choosable.find((t) => t.id === chosen) ?? choosable.find((t) => t.id === character.chosen) ?? choosable[0];
  const [opened, setOpened] = useState<string | null>(null);
  const toggle = useCallback((id: string) => setOpened((was) => (was === id ? null : id)), []);
  const perks = trait?.tree?.steps.flatMap((step) => step.perks.flatMap((p) => [p, ...(p.under ?? [])])) ?? [];
  const open = perks.find((p) => p.id === opened);
  const perk = (p: Perk) => <PerkButton key={p.id} perk={p} open={p.id === opened} below={!wide} detailId={detailId} toggle={toggle} />;

  const tiles = character.traits.map((t) => {
    const done = (t.progress && t.progress.done >= t.progress.total) || undefined;
    return t.tree ? (
      <Toggle key={t.id} value={t.id} className={styles.trait} data-part="trait" data-id={t.id} data-done={done} data-box>
        <TraitFace trait={t} />
      </Toggle>
    ) : (
      <div key={t.id} className={styles.trait} data-part="trait" data-id={t.id} data-done={done} data-box>
        <TraitFace trait={t} />
      </div>
    );
  });

  return (
    <Paned part="character" pane={wide && trait ? open ? <Detail key={open.id} perk={open} id={detailId} /> : <p data-part="pane-hint">Choose a perk to read it here.</p> : undefined}>
      {character.headline?.length ? (
        <ul className={styles.headline} data-part="headline">
          {character.headline.map((h) => (
            <li key={h.name} data-part="headline-item" data-id={h.id}>
              <b>{h.value}</b> <span>{h.name}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {character.about && <p data-part="character-about">{character.about}</p>}
      {choosable.length > 0 ? (
        <ToggleGroup
          className={styles.traits}
          data-part="traits"
          aria-label="Choose whose tree to show"
          value={trait ? [trait.id] : []}
          onValueChange={(value) => {
            if (value[0] === undefined) return;
            setChosen(value[0] as string);
            setOpened(null);
          }}
        >
          {tiles}
        </ToggleGroup>
      ) : (
        <div className={styles.traits} data-part="traits">
          {tiles}
        </div>
      )}
      {trait?.tree ? (
        <section className={styles.tree} data-part="tree" aria-label={`${trait.name} perks`}>
          <h2>{trait.name}</h2>
          {trait.tree.text && <p data-part="tree-text">{trait.tree.text}</p>}
          <ol className={styles.steps} data-part="steps">
            {trait.tree.steps.map((step, i) => (
              <li key={i} className={styles.step} data-part="step" data-locked={step.locked || undefined}>
                {(step.name || step.needs) && (
                  <div className={styles.stepHead} data-part="step-head">
                    {(step.name || step.locked) && (
                      <h3 data-part="step-name">
                        {step.locked && (
                          <>
                            <span data-part="lock" aria-hidden="true" />
                            <Unseen>Locked{step.name ? ": " : ""}</Unseen>
                          </>
                        )}
                        {step.name}
                      </h3>
                    )}
                    {step.needs && <p data-part="step-needs">{step.needs}</p>}
                  </div>
                )}
                {step.perks.map((p) =>
                  p.joins !== undefined && !p.large ? (
                    <div key={p.id} className={styles.bridge} data-part="bridge" data-state={p.state}>
                      <p data-part="joins">{p.joins}</p>
                      {perk(p)}
                    </div>
                  ) : (
                    <div key={p.id} className={styles.branch} data-part="branch" data-state={p.state}>
                      {perk(p)}
                      {p.under?.length ? (
                        <div className={styles.twigs} data-part="twigs">
                          {p.under.map(perk)}
                        </div>
                      ) : null}
                    </div>
                  ),
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : (
        character.note && (
          <p className={styles.note} data-part="character-note" data-box>
            {character.note}
          </p>
        )
      )}
      {character.lists?.map((l) => (
        <section key={l.name} className={styles.listing} data-part="listing" data-section={slug(l.name)} aria-label={l.name}>
          <h2>{l.name}</h2>
          <ul>
            {l.rows.map((r, i) => (
              <li key={`${i} ${r.name}`} className={styles.row} data-part="listing-row" data-icon={r.icon ? "" : undefined}>
                {r.icon && (
                  <span className={styles.icon} data-part="listing-icon" aria-hidden="true">
                    {r.icon}
                  </span>
                )}
                <b data-part="listing-value">{r.value}</b>
                <span data-part="listing-name">{r.name}</span>
                {r.note && <span data-part="listing-note">{r.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Paned>
  );
}
