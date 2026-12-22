// A made-up game with every region of the frame and every part, in two looks: ?look=pixel or ?look=clean.
// ?live is the same game on its live tier: one view, a map that follows the player, and two
// documents fetched together, one of them a state file announced on events.
import { useMemo } from "react";
import { createRoot } from "react-dom/client";
import { Frame, Nothing, useGet, useLatest, type Now } from "../src/index";
import { CollectionsPart, type CollectionsDescription } from "../src/collections";
import { InventoryPart, type InventoryDescription } from "../src/inventory";
import { CharacterPart, type CharacterDescription } from "../src/character";
import { QuestsPart, type QuestsDescription } from "../src/quests";
import { linksView } from "../src/links";
import { MapPart, type Coordinates, type Kind, type MapDescription, type Marker, type Point, type Tiles } from "../src/map";
import "./style.css";

interface State {
  last: string;
  saves: { id: string; name: string; savedAt: string; ground: "picture" | "tiles"; seen: number }[];
  updatedAt?: string;
  // Makes the summary throw, standing in for a fault in a game's own code.
  fault?: boolean;
}

const look = new URLSearchParams(location.search).get("look") === "clean" ? "clean" : "pixel";
document.documentElement.dataset.look = look;

const kinds: Kind[] = [
  { id: "lantern", name: "Lanterns", colour: "#ffcf4a" },
  { id: "shell", name: "Shells", colour: "#6fe0d0" },
  { id: "door", name: "Doors", colour: "#ff7a9c" },
];
const quietKinds = kinds.map((k) => ({ ...k, quiet: true }));

function picture(seen: number) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [96, 64];
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 96, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 96; x += 8) {
      if ((x * 7 + y * 3) % 5 >= seen) continue;
      ctx.fillStyle = "#3a2f7a";
      ctx.fillRect(x, y, 8, 8);
      ctx.fillStyle = "#9d8cf0";
      ctx.fillRect(x, y, 8, 1);
    }
  }
  return canvas;
}

// Tiles drawn here as data URLs, standing in for the pyramid a hub serves.
function tile(z: number, x: number, y: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = `hsl(${140 + z * 25} 35% ${18 + ((x + y) % 2) * 6}%)`;
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = "rgb(255 255 255 / 0.25)";
  ctx.strokeRect(0.5, 0.5, 63, 63);
  return canvas.toDataURL();
}

const markers = [
  { x: 12, y: 10, kind: "lantern" },
  { x: 40, y: 22, kind: "lantern" },
  { x: 70, y: 44, kind: "shell" },
  { x: 30, y: 50, kind: "door" },
];

const maps = new Map<string, MapDescription>();

function mapOf(save: State["saves"][number]): MapDescription {
  const label = `Made-up map of ${save.name}, with ${markers.length} markers`;
  const key = `${save.id} ${save.ground} ${save.seen}`;
  if (!maps.has(key)) {
    maps.set(
      key,
      save.ground === "tiles"
        ? { key: save.id, ground: { tile, tileSize: 64, maxZoom: 3, left: 0, top: 0, size: 96 }, markers, kinds, here: { x: 48, y: 30, name: "you are here" }, label, note: "Tiles from a pyramid, as a hub serves them." }
        : { key: save.id, ground: { picture: picture(save.seen), width: 96, height: 64 }, markers, kinds: quietKinds, here: { x: 32, y: 16, width: 16, height: 8, name: "saved here" }, label, note: "A picture the client draws itself." },
    );
  }
  return maps.get(key)!;
}

// Made afresh on each draw, as a game's client does, with an icon that has elements inside it.
const collections = (): CollectionsDescription => ({
  found: 14,
  total: 40,
  sections: [
    {
      name: "Found",
      items: [
        { name: "Lanterns", found: 3, total: 12 },
        {
          name: "Shells",
          icon: (
            <svg viewBox="0 0 8 8" width="16" height="16" aria-hidden="true">
              <path d="M1 7h6L4 1z" fill="currentColor" />
            </svg>
          ),
          found: 2, total: 4, members: [{ name: "spiral shell", found: true }, { name: "fan shell", found: true }, { found: false }, { found: false }] },
        {
          name: "Letters",
          found: 9,
          total: 24,
          parts: [
            { name: "From the north", found: 5, total: 8, members: [{ name: "first letter", found: true }, { name: "lost letter", found: false }, { found: false }] },
            { name: "From the south", found: 4, total: 16 },
          ],
        },
        {
          name: "Stones",
          found: 2,
          total: 5,
          open: true,
          grid: true,
          note: "1 more found that the list does not hold.",
          members: [
            { name: "Red stone", found: true, icon: <Shape colour="#e05a4a" />, detail: { name: "Red stone", text: "A made-up stone, warm to the touch.", facts: [{ name: "Weight", value: "2" }], picture: <Shape colour="#e05a4a" size={48} /> } },
            { found: false },
            { name: "Blue stone", found: true, icon: <Shape colour="#4a8ae0" />, detail: { name: "Blue stone", text: "A made-up stone, cold as a lake." } },
            { found: false },
            { found: false },
          ],
        },
      ],
    },
    { name: "Journey", items: [{ name: "Steps", found: 123456 }, { name: "Time played", value: "12:04:55" }] },
  ],
  note: "Last found 3 hours ago.",
  spoilers: { id: "specimen", label: "Show names of what's missing", note: "May spoil the made-up story" },
});

function Shape({ colour, size = 32 }: { colour: string; size?: number }) {
  return (
    <svg viewBox="0 0 8 8" width={size} height={size} aria-hidden="true">
      <path d="M4 1 7 4 4 7 1 4z" fill={colour} />
    </svg>
  );
}

const dart = { name: "Dart", icon: <Shape colour="#ffcf4a" />, detail: { name: "Dart", text: "A made-up dart.", facts: [{ name: "Uses left", value: "5" }], picture: <Shape colour="#ffcf4a" size={48} /> } };
const inventory = (): InventoryDescription => ({
  headline: [{ name: "Coins", value: "321" }],
  sections: [
    {
      name: "Staves",
      layout: "cards",
      things: [
        {
          name: "Oak staff",
          held: true,
          meters: [{ name: "Charge", value: 80, max: 120, kind: "charge" }],
          facts: [{ name: "Delay", value: "0.20 s" }, { name: "Capacity", value: "3" }],
          slots: [{ name: "Always casts", things: [dart] }, { things: [dart, null, { name: "Odd spark" }] }],
        },
        { name: "Spare staff", facts: [{ name: "Delay", value: "0.05 s" }], slots: [{ things: [null, null] }] },
        { name: "Shop staff", value: "$ 9999", dim: true, marks: ["New"], facts: [{ name: "Capacity", value: "2" }] },
      ],
    },
    {
      name: "Pouch",
      things: [
        { name: "Ore", count: 1640, icon: <Shape colour="#c9a26b" size={20} /> },
        { name: "Moss", count: 3 },
        { name: "Flask", meters: [{ name: "Water", value: 600, max: 1000, text: "60%" }], note: "Half full." },
      ],
    },
    { name: "Loose darts", layout: "slots", things: [dart, { name: "Pebble" }], note: "2 more the list does not hold." },
  ],
});

function MapView({ reply, save }: Now<State>) {
  const s = reply.saves.find((x) => x.id === save?.id);
  if (!s) return <Nothing>There are no saves yet.</Nothing>;
  if (!s.seen) return <Nothing>Nothing of the map has been seen in this save yet.</Nothing>;
  return <MapPart map={mapOf(s)} />;
}

// A document of the view's own, fetched again when the save is.
function Notes({ save }: Now<State>) {
  const note = useGet<{ text: string }>(save ? `note?save=${save.id}` : null, save && `${save.id} ${save.time}`);
  return (
    <div className="specimen-notes" data-box>
      <h2>Notes</h2>
      {note && <p className="specimen-note">{note.text}</p>}
      <p>A view of the game's own sits after the shared ones.</p>
      <p>
        <a href="?look=pixel">Pixel look</a> · <a href="?look=clean">Clean look</a>
      </p>
    </div>
  );
}

interface Live {
  here: { x: number; y: number; heading: number } | null;
  walkers: { name: string; x: number; y: number; heading: number; colour: string }[];
  lanterns: Point[];
  beacons?: Point[];
}

interface LiveReply {
  // Left out until the hub can first read it.
  state?: State;
  live: Live;
}

const fresh = (time?: string) => !!time && Date.now() - Date.parse(time) < 5000;

function walker(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, marker?: Marker, turn = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.beginPath();
  ctx.moveTo(0, -size / 2);
  ctx.lineTo(size * 0.4, size / 2);
  ctx.lineTo(-size * 0.4, size / 2);
  ctx.closePath();
  ctx.fillStyle = marker?.colour ?? "#ff7a9c";
  ctx.fill();
  ctx.lineWidth = Math.max(1, size / 10);
  ctx.strokeStyle = "#000";
  ctx.stroke();
  ctx.restore();
}

const liveKinds: Kind[] = [
  { id: "lantern", name: "Lanterns", colour: "#ffcf4a", labelsFrom: 7, count: "lit" },
  { id: "walker", name: "Walkers", colour: "#ff7a9c", paint: walker, size: 24 },
  { id: "beacon", name: "Beacons", colour: "#9d8cf0", edge: true },
];

// Made-up terms: north first, then east, in paces of two world units.
const coordinates: Coordinates = {
  axes: ["N", "E"],
  separator: " / ",
  show: (x, y) => [String(Math.round(-y)), String(Math.round(x))],
  read: (values) => {
    const [n, e] = values.map((v) => (v === "" ? NaN : Number(v)));
    return Number.isFinite(n) && Number.isFinite(e) ? { x: e!, y: -n! } : null;
  },
  unit: "paces",
  scale: 2,
};

// A pyramid whose replies carry the picture, as a saves tier's may.
const liveGround: Tiles = {
  tile: (z, x, y) => `${z}/${x}/${y}`,
  image: async (url) => {
    const [z, x, y] = url.split("/").map(Number);
    return tile(z!, x!, y!);
  },
  tileSize: 64,
  maxZoom: 4,
  left: 0,
  top: 0,
  size: 1024,
};

const trail: Point[] = [];

function LiveMap({ reply }: Now<LiveReply>) {
  const stale = !fresh(useLatest<LiveReply>().modified);
  const { here, walkers, lanterns, beacons = [] } = reply.live;
  const walked = useMemo(() => {
    const last = trail.at(-1);
    if (here && (!last || Math.hypot(last.x - here.x, last.y - here.y) > 1)) trail.push({ x: here.x, y: here.y });
    return trail.slice();
  }, [here]);
  const map = useMemo<MapDescription>(
    () => ({
      key: "live",
      ground: liveGround,
      kinds: liveKinds,
      legend: "show",
      closeUp: 6,
      coordinates,
      markers: [...lanterns.map((l, i) => ({ ...l, kind: "lantern", label: `Lantern ${i + 1}` })), ...walkers.map((w) => ({ x: w.x, y: w.y, kind: "walker", id: w.name, label: w.name, colour: w.colour, heading: w.heading })), ...beacons.map((b) => ({ ...b, kind: "beacon" }))],
      places: walkers.map((w) => ({ name: w.name, x: w.x, y: w.y })),
      here: here ? { ...here, name: "you", live: true, readout: stale ? "Was at" : "You", colour: "#6fe0d0" } : undefined,
      paths: [{ points: walked, colour: "#ffcf4a", edge: "#000", dashed: true }],
      label: "Made-up map of where you are now",
      note: "Live from a made-up adapter.",
    }),
    [reply.live, stale, walked],
  );
  if (!here) return <Nothing>Waiting for you to enter the made-up world.</Nothing>;
  return <MapPart map={map} />;
}

const how = (
  <>
    <p>The live tier would show where you are as you walk, about once a second.</p>
    <p>Install the made-up adapter from the gaming PC.</p>
  </>
);
const listSaves = (state: State) => ({ last: state.last, saves: state.saves.map((s) => ({ id: s.id, name: s.name, time: s.savedAt })) });

createRoot(document.getElementById("frame")!).render(
  new URLSearchParams(location.search).has("live") ? (
    <Frame<LiveReply>
      id="specimen-live"
      name="Specimen"
      document={["state", "live"]}
      events
      saves={(reply) => (reply.state ? listSaves(reply.state) : { saves: [] })}
      live={{ on: (_, doc) => fresh(doc.modified), offer: "Follow along live", how }}
      views={[{ name: "Map", show: LiveMap }]}
    />
  ) : (
  <Frame<State>
    id="specimen"
    name="Specimen"
    document="state"
    saves={listSaves}
    live={{ on: (state) => fresh(state.updatedAt), offer: "Follow along live", how }}
    summary={(state, save) => {
      if (state.fault) throw new Error("a made-up fault");
      return (
        save && (
          <>
            <span>
              Next: <strong>the lighthouse</strong>
            </span>
            <span>120 m north</span>
          </>
        )
      );
    }}
    views={[
      linksView([
        { title: "Specimen wiki", url: "https://wiki.example.org/specimen", note: "A made-up fan wiki; its pages past the first may spoil the made-up game." },
        { title: "Lantern finder", url: "https://tools.example.org/lanterns", note: "A made-up tool that lists lanterns by area." },
      ]),
      { name: "Notes", show: Notes },
      { name: "Collections", show: () => <CollectionsPart collections={collections()} /> },
      { name: "Inventory", show: () => <InventoryPart inventory={inventory()} /> },
      { name: "Map", show: MapView },
      { name: "Quests", show: () => <QuestsPart quests={quests()} /> },
      { name: "Character", show: () => <CharacterPart character={character()} /> },
    ]}
  />
  ),
);

// ?quests=plain: a log where nothing opens, as a list of challenges with their progress.
const plain = new URLSearchParams(location.search).get("quests") === "plain";

function quests(): QuestsDescription {
  const all = log();
  return plain ? { lists: all.lists.map((l) => ({ ...l, groups: l.groups.map((g) => ({ ...g, quests: g.quests.map(({ detail, ...q }) => q) })) })) } : all;
}

function log(): QuestsDescription {
  return {
  lists: [
    {
      name: "Active",
      groups: [
        {
          quests: [
            {
              id: "lighthouse",
              name: "Light the lighthouse",
              tracked: true,
              main: true,
              line: "Climb the spiral stair.",
              tag: "Story",
              detail: {
                about: "Story",
                objectives: [
                  { text: "Find the keeper's key.", done: true },
                  { text: "Climb the spiral stair.", current: true },
                  { text: "Count the gulls on the way up.", tags: ["Optional", "Total 40"] },
                ],
                text: ["The lamp has been dark since the storm. Someone has to climb up and light it."],
              },
            },
            { id: "nets", name: "Mend the nets", line: "Ask at the harbour.", tag: "Errand", detail: { objectives: [{ text: "Ask at the harbour.", current: true }] } },
            { id: "shells", name: "Find twelve shells", tag: "Challenge", progress: { done: 7, total: 12 } },
          ],
        },
      ],
    },
    {
      name: "Done",
      empty: "Nothing finished yet.",
      groups: [
        { name: "Completed", quests: [{ id: "boat", name: "Bail out the boat", state: "done", tag: "Errand", detail: { text: ["The boat floats again."] } }] },
        { name: "Failed", quests: [{ id: "ferry", name: "Catch the morning ferry", state: "failed", tag: "Errand" }] },
      ],
    },
  ],
  };
}

function character(): CharacterDescription {
  return {
  headline: [
    { name: "Level", value: "7" },
    { id: "unspent", name: "Points to spend", value: "2" },
  ],
  about: "A lighthouse keeper's apprentice.",
  chosen: "wits",
  traits: [
    {
      id: "strength",
      name: "Strength",
      value: 5,
      max: 10,
      tree: { text: "How much you can carry up the stair.", steps: [{ name: "First", needs: "Needs Strength 3", perks: [{ id: "rope", name: "Strong rope", rank: 1, max: 1, state: "owned", large: true, detail: { about: "Owned", levels: ["Carry one more coil."] } }] }] },
    },
    {
      id: "wits",
      name: "Wits",
      value: 3,
      max: 10,
      tree: {
        text: "How quickly you read the sea.",
        steps: [
          {
            name: "First",
            needs: "Needs Wits 2",
            perks: [
              {
                id: "tides",
                name: "Tide tables",
                rank: 1,
                max: 2,
                state: "owned",
                large: true,
                detail: { about: "Owned", levels: ["Know the next high tide.", "Know the next two."] },
                under: [
                  { id: "moon", name: "Moon phases", rank: 0, max: 1, state: "open", detail: { about: "Not owned", levels: ["See the moon's phase."] } },
                  { id: "gulls", name: "Gull calls", rank: 1, max: 1, state: "owned", detail: { about: "Owned", levels: ["Hear a storm coming."] } },
                ],
              },
              { id: "stars", name: "Star lore", rank: 0, max: 1, state: "open", joins: "Joins Tide tables and Fog sense", detail: { about: "Not owned", levels: ["Steer by the stars."] } },
              { id: "fog", name: "Fog sense", rank: 0, max: 1, state: "open", large: true, detail: { about: "Not owned", levels: ["See through fog."] } },
            ],
          },
          { name: "Second", needs: "Needs Wits 6", locked: true, perks: [{ id: "storm", name: "Storm reader", rank: 0, max: 3, state: "locked", large: true, detail: { about: "Locked: needs Wits 6", levels: ["Read a storm.", "Read it sooner.", "Read it from the shore."] } }] },
        ],
      },
    },
    { id: "keeper", name: "Keeper", value: 4, valueName: "level", progress: { done: 300, total: 1000, label: "300 / 1,000 XP" }, note: "2 promotions", tag: "Last played" },
    { id: "mender", name: "Mender", value: 9, progress: { done: 0, total: 0, label: "Top level" }, note: "0 promotions" },
  ],
  lists: [{ name: "Skills", rows: [{ name: "Knots", value: "6", note: "120 XP", icon: <Shape colour="#c9a26b" size={20} /> }, { name: "Rowing", value: "2", note: "15 XP" }] }],
  };
}
