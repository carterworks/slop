import "./base.css";
import { memo, type ReactNode } from "react";
import { Details, Facts, useDetail, type Detail, type Fact } from "./detail";
import styles from "./inventory.module.css";
import { same } from "./same";

export { Facts, type Detail, type Fact };

// How full something is, such as a wand's mana or what a flask holds.
export interface Meter {
  name: string;
  value: number;
  max: number;
  // Shown in place of "value / max", such as "60%".
  text?: string;
  // Names the meter for a look, which colours it by [data-kind].
  kind?: string;
}

// What a thing holds, in order, with an empty slot as null: a wand's spells.
export interface Slots {
  name?: string;
  things: (Thing | null)[];
}

export interface Thing {
  name: string;
  icon?: ReactNode;
  count?: number;
  // Shown in place of the count, such as a price.
  value?: string;
  // Short words beside the name, such as "New".
  marks?: string[];
  // The one in the player's hand.
  held?: boolean;
  // Out of the player's reach, such as what costs more than they have.
  dim?: boolean;
  meters?: Meter[];
  facts?: Fact[];
  slots?: Slots[];
  note?: string;
  // What a tap on its icon opens.
  detail?: Detail;
}

export interface InventorySection {
  name?: string;
  // Rows of names and counts, cards side by side, or a grid of icons.
  layout?: "rows" | "cards" | "slots";
  things: Thing[];
  note?: string;
}

export interface InventoryDescription {
  // What is counted rather than held, such as money.
  headline?: Fact[];
  sections: InventorySection[];
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

// beside: the thing's name is next to it, so an icon with nothing to open says nothing more.
function Slot({ thing, beside }: { thing: Thing | null; beside?: boolean }) {
  const show = useDetail();
  if (!thing) return <span className={styles.slot} data-part="slot" />;
  const face = thing.icon ?? <span className={styles.bare}>{thing.name}</span>;
  const { detail } = thing;
  if (!detail && beside) {
    return (
      <span className={styles.slot} data-part="slot" aria-hidden="true">
        {face}
      </span>
    );
  }
  if (!detail) {
    return (
      <span className={styles.slot} data-part="slot" role="img" aria-label={thing.name}>
        {face}
      </span>
    );
  }
  return (
    <button type="button" className={styles.slot} data-part="slot" data-thing aria-label={thing.name} onClick={(e) => show(detail, e.currentTarget)}>
      {face}
    </button>
  );
}

function Meter({ name, value, max, text, kind }: Meter) {
  const share = max ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <p className={styles.meter} data-part="meter" data-kind={kind}>
      <span data-part="meter-name">{name}</span>
      <span data-part="meter-value">
        {text ?? (
          <>
            {value}
            <span className={styles.muted}> / {max}</span>
          </>
        )}
      </span>
      <span className={styles.bar} data-part="meter-bar" aria-hidden="true" style={{ "--frame-done": `${share * 100}%` } as Record<string, string>} />
    </p>
  );
}

const Item = memo(function Item({ thing, layout }: { thing: Thing; layout: string }) {
  if (layout === "slots") {
    return (
      <li data-part="thing">
        <Slot thing={thing} />
      </li>
    );
  }
  const amount = thing.value ?? thing.count?.toLocaleString("en");
  return (
    <li className={styles.thing} data-part="thing" data-held={thing.held || undefined} data-dim={thing.dim || undefined} data-box={layout === "cards" || undefined}>
      <div className={styles.head} data-part="thing-head">
        {thing.icon && <Slot thing={thing} beside />}
        <h3 className={styles.name} data-part="thing-name">
          {thing.name}
          {thing.held && <span className={styles.hidden}> (held)</span>}
          {thing.marks?.map((m) => (
            <span key={m} className={styles.mark} data-part="mark">
              {m}
            </span>
          ))}
        </h3>
        {amount && <span data-part="thing-count">{amount}</span>}
      </div>
      {thing.meters?.map((m) => <Meter key={m.name} {...m} />)}
      {thing.facts?.length ? <Facts facts={thing.facts} /> : null}
      {thing.slots?.map((s, i) => (
        <div key={s.name ?? i} className={styles.group} data-part="slots-group">
          {s.name && <p data-part="slots-name">{s.name}</p>}
          <div className={styles.slots} data-part="slots">
            {s.things.map((t, j) => (
              <Slot key={j} thing={t} />
            ))}
          </div>
        </div>
      ))}
      {thing.note && (
        <p className={styles.muted} data-part="thing-note">
          {thing.note}
        </p>
      )}
    </li>
  );
}, (a, b) => a.layout === b.layout && same(a.thing, b.thing));

// What the player holds, in sections; a thing's icon opens its detail.
export function InventoryPart({ inventory }: { inventory: InventoryDescription }) {
  const { headline, sections } = inventory;
  return (
    <Details>
      <div className={styles.inventory} data-part="inventory">
        {headline?.length ? <Facts facts={headline} part="inventory-headline" /> : null}
        {sections.map((s, i) => {
          const layout = s.layout ?? "rows";
          return (
            <section key={s.name ?? i} className={styles.section} data-part="inventory-section" data-section={s.name && slug(s.name)} data-layout={layout} data-box>
              {s.name && <h2>{s.name}</h2>}
              <ul className={styles[layout]} data-part="things">
                {s.things.map((t, j) => (
                  <Item key={`${j} ${t.name}`} thing={t} layout={layout} />
                ))}
              </ul>
              {s.note && (
                <p className={styles.muted} data-part="inventory-note">
                  {s.note}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </Details>
  );
}
