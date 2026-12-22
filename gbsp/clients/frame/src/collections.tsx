import "./base.css";
import { Switch } from "@base-ui/react/switch";
import { memo, useId, useState, type ReactNode } from "react";
import styles from "./collections.module.css";
import { Details, useDetail, type Detail } from "./detail";
import { same } from "./same";

export type { Detail };

export interface Member {
  // Left out for a member whose name the game keeps from the player until it is found.
  name?: string;
  found: boolean;
  icon?: ReactNode;
  // What a tap on it opens.
  detail?: Detail;
}

export interface Collection {
  name: string;
  icon?: ReactNode;
  found?: number;
  // Out of how many there are; a bar shows how far along it is.
  total?: number;
  // Shown in place of the count, such as a time played.
  value?: string;
  // It opens to its members, or to the smaller collections it is made of.
  members?: Member[];
  // Its members are a grid of their icons, in order, an unfound one with no icon an empty slot.
  grid?: boolean;
  parts?: Collection[];
  // Open until the player closes it, rather than closed until tapped.
  open?: boolean;
  // A sentence under its members, such as what is left out of them.
  note?: string;
}

export interface Section {
  name?: string;
  items: Collection[];
}

export interface CollectionsDescription {
  found?: number;
  total?: number;
  // A sentence under the total, such as how old the collection is.
  note?: string;
  // The names of what is not found yet may spoil the game. The player shows or hides them with a
  // switch, remembered on this device per id; while hidden they are left out of the page.
  spoilers?: { id: string; label: string; note?: string };
  sections: Section[];
}

const count = ({ found, total, value }: Collection) => value ?? (total === undefined ? (found ?? 0).toLocaleString("en") : `${found ?? 0} / ${total}`);

const Bar = ({ found, total }: { found: number; total: number }) => (
  <span className={styles.bar} data-part="bar" aria-hidden="true" style={{ "--frame-done": `${total ? (100 * found) / total : 0}%` } as Record<string, string>} />
);

function Icon({ member }: { member: Member }) {
  const show = useDetail();
  const { detail, name, found } = member;
  if (detail) {
    return (
      <li data-part="member" data-found={found || undefined}>
        <button type="button" className={styles.slot} data-part="slot" aria-label={name ?? detail.name} onClick={(e) => show(detail, e.currentTarget)}>
          {member.icon}
        </button>
      </li>
    );
  }
  return (
    <li data-part="member" data-found={found || undefined}>
      <span className={styles.slot} data-part="slot" role={name ? "img" : undefined} aria-label={name}>
        {member.icon}
      </span>
    </li>
  );
}

const Item = memo(function Item({ item }: { item: Collection }) {
  // What a player opened stays open across refreshes, as long as the row is there.
  const [open, setOpen] = useState(!!item.open);
  const id = useId();
  const head = (
    <>
      <span className={styles.name} data-part="item-name">
        {item.icon}
        {item.name}
      </span>
      <span data-part="item-count">{count(item)}</span>
      {item.total !== undefined && <Bar found={item.found ?? 0} total={item.total} />}
    </>
  );
  const members = item.parts?.length ? (
    <ul className={`${styles.collection} ${styles.inner}`} data-part="collection">
      {item.parts.map((p) => (
        <Item key={p.name} item={p} />
      ))}
    </ul>
  ) : item.members?.length ? (
    <ul className={item.grid ? styles.icons : styles.members} data-part="members">
      {item.members.map((m, i) =>
        item.grid ? (
          <Icon key={i} member={m} />
        ) : (
          <li key={i} className={m.found ? undefined : styles.missing} data-part="member" data-found={m.found || undefined}>
            {m.name ?? "unknown"}
          </li>
        ),
      )}
    </ul>
  ) : null;
  const inside = members && (
    <>
      {members}
      {item.note && (
        <p className={styles.note} data-part="item-note">
          {item.note}
        </p>
      )}
    </>
  );
  const done = item.total !== undefined && (item.found ?? 0) >= item.total;
  if (!inside) {
    return (
      <li className={styles.item} data-part="item" data-done={done || undefined}>
        <div className={styles.head} data-part="item-head">
          {head}
        </div>
      </li>
    );
  }
  return (
    <li className={styles.item} data-part="item" data-done={done || undefined}>
      <button type="button" className={styles.head} data-part="item-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {head}
      </button>
      <div id={id} hidden={!open}>
        {inside}
      </div>
    </li>
  );
}, (a, b) => same(a.item, b.item));

const remembered = (id: string, on?: boolean) => {
  const key = `gbsp:${id}:spoilers`;
  try {
    if (on === undefined) return localStorage.getItem(key) === "shown";
    localStorage.setItem(key, on ? "shown" : "hidden");
  } catch {}
  return false;
};

const unspoiled = (c: Collection): Collection => ({
  ...c,
  members: c.members?.filter((m) => m.found || !m.name),
  parts: c.parts?.map(unspoiled),
});

// Collections of what the player has found out of what there is, in sections; a collection with
// members or parts opens to them.
export function CollectionsPart({ collections }: { collections: CollectionsDescription }) {
  const { found, total, note, spoilers, sections } = collections;
  const [spoiled, setSpoiled] = useState(() => !!spoilers && remembered(spoilers.id));
  const shown = spoilers && !spoiled ? sections.map((s) => ({ ...s, items: s.items.map(unspoiled) })) : sections;
  return (
    <Details>
      <div className={styles.collections} data-part="collections">
        {spoilers && (
          <label className={styles.spoilers} data-part="spoilers" data-box>
            <Switch.Root
              className={styles.switch}
              data-part="switch"
              checked={spoiled}
              onCheckedChange={(on) => {
                setSpoiled(on);
                remembered(spoilers.id, on);
              }}
            >
              <Switch.Thumb className={styles.thumb} data-part="switch-thumb" />
            </Switch.Root>
            <span>
              {spoilers.label}
              {spoilers.note && <small className={styles.note}>{spoilers.note}</small>}
            </span>
          </label>
        )}
        {(total !== undefined || note) && (
          <div className={styles.total} data-part="collections-total">
            {total !== undefined && (
              <>
                <span>
                  {found ?? 0} / {total}
                </span>
                <Bar found={found ?? 0} total={total} />
              </>
            )}
            {note && (
              <p className={styles.note} data-part="collections-note">
                {note}
              </p>
            )}
          </div>
        )}
        {shown.map((s, i) => (
          <section key={s.name ?? i} className={styles.section} data-part="collections-section" data-box>
            {s.name && <h2>{s.name}</h2>}
            <ul className={styles.collection} data-part="collection">
              {s.items.map((c) => (
                <Item key={c.name} item={c} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Details>
  );
}
