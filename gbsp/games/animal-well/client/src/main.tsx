import "@fontsource/tiny5/latin-400.css";
import "@fontsource/jersey-10/latin-400.css";
import { Frame, Nothing, useGet, type Now, type Save } from "@gbsp/frame";
import { CollectionsPart } from "@gbsp/frame/collections";
import { linksView } from "@gbsp/frame/links";
import { MapPart } from "@gbsp/frame/map";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { clock, gameDate } from "./format";
import { Glyph } from "./glyphs";
import { describe, repaint } from "./picture";
import type { MapReply, Slot, SlotsReply } from "./types";

const found = (cells: boolean[]) => cells.filter(Boolean).length;

function save(slot: Slot, reply: SlotsReply): Save {
  const name = `slot ${slot.slot}`;
  const digit = <span className="digit">{slot.slot}</span>;
  if (slot.empty) {
    return {
      id: String(slot.slot),
      name,
      stamp: "new",
      row: (
        <>
          {digit}
          <span className="when">new</span>
        </>
      ),
      label: `${name}, new`,
    };
  }
  // The file holds all three slots and the game's options, so its time is this slot's save only
  // when the two agree; savedAt is local time, as Date.parse reads a time with no zone.
  const sameSave = Math.abs(Date.parse(reply.fileTime) - Date.parse(slot.savedAt)) < 2 * 60e3;
  const [eggs, flames] = [found(slot.eggs), found(slot.flames)];
  return {
    id: String(slot.slot),
    name,
    stamp: gameDate(slot.savedAt),
    time: sameSave ? reply.fileTime : undefined,
    row: (
      <>
        {digit}
        <span className="when">{gameDate(slot.savedAt)}</span>
        <span className="found">
          <Glyph name="egg" />
          {eggs}
          <span className="flames">
            {slot.flames.map((lit, i) => (
              <Glyph key={i} name="flame" lit={lit} />
            ))}
          </span>
        </span>
      </>
    ),
    label: `${name}, ${gameDate(slot.savedAt)}, ${eggs} eggs, ${flames} flames`,
  };
}

const slotOf = (reply: SlotsReply, chosen?: Save) => reply.slots.find((s) => String(s.slot) === chosen?.id);

function MapView({ reply, save }: Now<SlotsReply>) {
  const slot = slotOf(reply, save);
  const played = slot && !slot.empty ? slot : null;
  const map = useGet<MapReply>(played && `map?slot=${played.slot}`, played && `${played.slot} ${played.savedAt}`);
  const [dim, setDim] = useState(false);
  if (!slot) return <Nothing>There are no slots in the save.</Nothing>;
  if (slot.empty) return <Nothing>This slot is new: there is no map yet.</Nothing>;
  if (!map) return null;
  const desc = describe(map, dim);
  if (!desc) return <Nothing>Nothing of the map has been seen in this slot yet.</Nothing>;
  return (
    <MapPart
      map={desc}
      onPick={(kind) => {
        setDim(kind !== null);
        repaint(kind !== null);
      }}
    />
  );
}

function CollectionsView({ reply, save }: Now<SlotsReply>) {
  const slot = slotOf(reply, save);
  if (!slot) return <Nothing>There are no slots in the save.</Nothing>;
  if (slot.empty) return <Nothing>This slot is new: nothing has been played in it yet.</Nothing>;
  const item = (name: string, found: number, icon?: Glyph, total?: number) => ({ name, found, total, icon: icon && <Glyph name={icon} /> });
  return (
    <CollectionsPart
      collections={{
        sections: [
          {
            name: "found",
            items: [
              item("eggs", found(slot.eggs), "egg", slot.eggs.length),
              item("flames", found(slot.flames), "flame", slot.flames.length),
              item("tools", slot.tools, "tool"),
              item("items", slot.items, "item"),
              item("matches", slot.matches, "match"),
              item("firecrackers", slot.firecrackers, "firecracker"),
              item("keys", slot.keys, "key"),
              item("bunnies", slot.bunnies, "bunny"),
            ],
          },
          { name: "journey", items: [item("steps", slot.steps), item("deaths", slot.deaths), item("hits", slot.hits, "heart"), { name: "play time", value: clock(slot.playTime) }] },
        ],
      }}
    />
  );
}

createRoot(document.getElementById("frame")!).render(
  <Frame<SlotsReply>
    id="animal-well"
    name="Animal Well"
    document="slots"
    saves={(reply) => ({ last: String(reply.lastPlayed), saves: reply.slots.map((s) => save(s, reply)) })}
    views={[
      linksView([
        { title: "Animal Well Wiki", url: "https://animalwell.wiki.gg/wiki/Main_Page", note: "A fan wiki of the game's items, places and secrets. Its main page gives nothing away; the pages past it can." },
        { title: "Steam discussions", url: "https://steamcommunity.com/app/813230/discussions/", note: "Players' forum for the game on Steam. Threads talk openly about secrets." },
      ]),
      { name: "Map", show: MapView },
      { name: "Collections", show: CollectionsView },
    ]}
  />,
);
