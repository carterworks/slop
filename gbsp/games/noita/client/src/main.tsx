// Japanese, which the font also draws, is left to the system: its subsets would add megabytes to the hub.
import "@fontsource/dotgothic16/latin-400.css";
import "@fontsource/dotgothic16/latin-ext-400.css";
import "@fontsource/dotgothic16/cyrillic-400.css";
import { Frame, type Doc } from "@gbsp/frame";
import { createRoot } from "react-dom/client";
import { CollectionsView } from "./progress";
import { CharacterView, Health, InventoryView } from "./run";
import "./style.css";
import type { Live } from "./types";

// The adapter writes once a second, and Last-Modified counts whole seconds.
const LIVE_MS = 5000;
const live = (doc: Doc<Live>) => !doc.savesOnly && !!doc.modified && Date.now() - Date.parse(doc.modified) < LIVE_MS;

createRoot(document.getElementById("frame")!).render(
  <Frame<Live>
    id="noita"
    name="Noita"
    document="live"
    events
    live={{
      on: (_, doc) => live(doc),
      offer: "Follow your run live",
      how: (
        <>
          <p>While Noita runs with GBSP's adapter turned on, this page follows your run as you play: every wand with its stats and spells, the perks you hold and what they do, your flasks, and what is on offer between levels, with spells you have never found marked.</p>
          <p>
            To add the adapter, on the gaming PC run <code>gbsp adapter install noita</code>, then in Noita's Mods menu turn on GBSP and allow unsafe mods. Allowing them lets every installed mod reach your computer, so do it only if you trust them all.
          </p>
        </>
      ),
    }}
    summary={({ player }) =>
      player && (
        <>
          <Health player={player} />
          {player.gold !== undefined && <span>$ {player.gold}</span>}
        </>
      )
    }
    views={[
      { name: "Character", show: CharacterView },
      { name: "Inventory", show: InventoryView },
      { name: "Collections", show: CollectionsView },
    ]}
  />,
);
