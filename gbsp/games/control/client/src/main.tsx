import "@fontsource/barlow-condensed/latin-400.css";
import "@fontsource/barlow-condensed/latin-ext-400.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-ext-600.css";
import { Frame, Nothing, useGet, type Now } from "@gbsp/frame";
import { CollectionsPart, type Collection } from "@gbsp/frame/collections";
import { createRoot } from "react-dom/client";
import "./style.css";

interface Save {
  slot: number;
  kind: "continue" | "mission";
  mission?: number;
  savedAt: string;
}

interface Tally {
  name: string;
  found: number;
  total: number;
}

interface Category extends Tally {
  groups: (Tally & { missing: string[] })[];
}

interface Collectibles {
  slot: number;
  savedAt: string;
  found: number;
  total: number;
  categories: Category[];
}

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const order = (save: Save) => (save.kind === "continue" ? -1 : (save.mission ?? 0));
const left = ({ found, total }: { found: number; total: number }) => (found >= total ? "all found" : `${total - found} left`);

const tally = (t: Tally): Collection => ({ name: t.name, found: t.found, total: t.total, value: `${t.found} / ${t.total} · ${left(t)}` });

function CollectionsView({ save }: Now<{ saves: Save[] }>) {
  const reply = useGet<Collectibles>(save ? `collectibles?slot=${save.id}` : null, save && `${save.id} ${save.time}`);
  if (!save) return <Nothing>Control has no save yet.</Nothing>;
  if (!reply) return null;
  return (
    <CollectionsPart
      collections={{
        found: reply.found,
        total: reply.total,
        note: left(reply),
        // The game never shows what is missing, and some names give story events away.
        spoilers: { id: "control", label: "Show names of what's missing", note: "May spoil the story" },
        sections: [
          {
            items: reply.categories.map((c) => ({
              ...tally(c),
              parts: c.groups.map((g) => ({ ...tally(g), open: true, members: g.missing.map((name) => ({ name, found: false })) })),
            })),
          },
        ],
      }}
    />
  );
}

createRoot(document.getElementById("frame")!).render(
  <Frame<{ saves: Save[] }>
    id="control"
    name="Control"
    document="saves"
    saves={({ saves }) => ({
      last: saves.find((s) => s.kind === "continue")?.slot.toString(),
      saves: saves
        .toSorted((a, b) => order(a) - order(b))
        .map((s) => ({ id: String(s.slot), name: s.kind === "continue" ? "Continue" : `Mission Select ${s.mission}`, time: s.savedAt, stamp: when.format(new Date(s.savedAt)) })),
    })}
    views={[{ name: "Collections", show: CollectionsView }]}
  />,
);
