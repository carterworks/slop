# The frame

Every game's client is built from this package ([ADR 0011](../../docs/adr/0011-clients-share-a-frame-and-its-words.md)). It holds the frame (the status element, the views' tabs, the notices and the offer of the live tier), the talk with the hub, the shared parts that draw a view (Map, Collections, Inventory, Quests, Character, Links), and the smoke harness. They are Preact components written against React's API, with [Base UI](https://base-ui.com) for what a player operates and CSS modules for their styles ([ADR 0012](../../docs/adr/0012-the-frame-is-preact-components.md)). A game's client is a Preact application that gives the frame its name, its documents, how to describe its saves, its views and a stylesheet for its look.

`pnpm dev` here serves the specimen, a made-up game with every region and every part, in two looks (`?look=pixel`, `?look=clean`) and on its live tier (`?live`). `pnpm smoke` builds it and the library and checks both. No content in it comes from any game.

The exported types carry a comment on each field; this file says how the pieces fit together and what they promise.

## Building a client from it

Copy the demo's client, [games/demo/client](../../games/demo/client). In outline:

```tsx
import { Frame, Nothing, useGet, type Now } from "@gbsp/frame";
import { linksView } from "@gbsp/frame/links";
import { MapPart } from "@gbsp/frame/map";
import { createRoot } from "react-dom/client";

function MapView({ reply, save }: Now<SlotsReply>) {
  const slot = reply.slots.find((s) => String(s.slot) === save?.id);
  const map = useGet<MapReply>(slot ? `map?slot=${slot.slot}` : null, slot && `${slot.slot} ${slot.savedAt}`);
  if (!slot) return <Nothing>There are no slots in the save.</Nothing>;
  return map ? <MapPart map={describe(map)} /> : null;
}

createRoot(document.getElementById("frame")!).render(
  <Frame<SlotsReply>
    id="my-game"
    name="My Game"
    document="slots"
    saves={(reply) => ({ last: reply.last, saves: reply.slots.map(save) })}
    live={{ on: (reply, doc) => fresh(doc), offer: "Follow along live", how: <>...</> }}
    summary={(reply, save) => <>...</>}
    views={[{ name: "Map", show: MapView }, { name: "Collections", show: CollectionsView }, linksView([...])]}
  />,
);
```

- `package.json` depends on `"@gbsp/frame": "workspace:*"` and on `preact` at the version the frame's own `devDependencies` name. `vite.config.ts` is `defineConfig(client({ id, documents }))` from `@gbsp/frame/vite`, which points React's names at Preact and compiles JSX for them. `tsconfig.json` is `{ "extends": "@gbsp/frame/tsconfig", "include": ["src"] }`, which does the same for types and skips Base UI's own type files, which do not agree with Preact's.
- A client imports React's names (`react`, `react-dom/client`), not Preact's, and renders into `<div id="frame">`, so the aliases are its only tie to Preact.
- A view's `name` is a word from the glossary's "Views" section ([GLOSSARY.md](../../GLOSSARY.md)) that means what the view shows, whatever the game calls it. Tabs follow the glossary's order, which the frame keeps in `src/views.ts` and its smoke test checks against the glossary; a name not there comes after the ones that are, and Links is always last. When no word fits, add one to the glossary and to `src/views.ts`, in its place, in the same change: a game about factories would add one for its production. A view no shared part can draw is the game's own component inside the frame, and becomes a part when a second game draws the same thing. Something that matters only now and then, such as what a shop offers while the player stands in it, is not a view: it appears inside the view it bears on, while it applies. And no view shows what the game withholds ([AGENTS.md](../../AGENTS.md)).
- A view's `show` gets `{ reply, doc, save }` and says there is nothing to show yet with `<Nothing>a sentence</Nothing>`, which the frame puts in the notices. A view is drawn only while it is shown, and again only when the reply or the chosen save changed; a hidden view keeps what it last drew. A view that throws, or a `saves`, `summary` or `live.on` that throws, is a notice that says the fault is the page's, and is drawn again at the next change.
- `useGet(path, key)` fetches a document a view needs beside the game's own, again only when `key` changes, as a map is only when its save is saved again. While the next fetch for a path loads or fails, the view goes on showing what that path last gave; another save's data never stands in for a path that failed.
- `document` may be a list of names, fetched together, each on its own; the reply holds each body under its name. One the hub says it cannot give (being built, not found, unreadable) holds back none of the others and is missing from the reply until it first answers, so a game's code expects a document read by a reader to be missing. One the hub did not answer at all, before it has ever answered, holds back the whole reply, so a game can count on its state files being there. An announcement on `events` fetches again only the document it names; the poll fetches them all. `doc.modified` is the newest of their ages.
- `doc.modified` is a state file's `Last-Modified` moved onto the device's clock; it is the only sign that the game has stopped, so a game's `live.on` decides from its age. `doc.savesOnly` is the hub's `GBSP-Tier: saves`. `useLatest()` gives the newest reply and draws again each second, for what changes with the age of the state rather than with the reply, such as a live position that goes stale once the game stops writing it; `summary` is drawn the same way.
- The chosen save is in the URL's fragment as `save=<id>`, so a reload or a shared link opens on it; choosing another clears the rest of the fragment. `param`, `setParams` and `useHash` read and write the fragment, and everything drawn from it follows a change.

## The regions

```
┌ head (sticky, the same in every view) ─────────────┐
│ status element: NAME  [save ▾]  age  tier          │  line over a page view,
│                 summary (the game's, optional)     │  card over a full-screen view
│                 ▸ offer of the live tier           │
│ tabs: Map  Quests  …  Collections  Production  Links│
│ notices                                            │
└────────────────────────────────────────────────────┘
  list of saves (a popup under the status element, when opened)
  view (a page view in the flow; a full-screen view fixed under the head)
```

- **Status element.** The game's name, the save (a button that opens the list of saves when there is more than one), how old the state is (the save's `stamp`, in the game's own words, then its age, which on the live tier is how long since the state file was updated), the tier ("Live" or "Last save"), the game's summary and the offer. Once a state file has been written and the game no longer counts the page as live, the offer's line says how long ago the live state stopped, in the same words in every game; a game does not word this itself. On the live tier and once it has stopped, an age under a minute reads "just now", so its width does not change every second.
- **Tabs.** Base UI's Tabs: one tab in the tab order, arrow keys that select as they move, Home and End; one row that scrolls sideways when it outgrows a phone. One view has no tabs. The view is remembered per game in `localStorage`, and each view's scroll position while the page is open.
- **Notices.** One `role="status"` region under the tabs, for what the hub said (it cannot be reached or gave no answer within 10 seconds, it cannot read the game, a 404, a document being built), a view's `<Nothing>`, and a fault in the client's own code, which says so rather than blaming the hub. A problem says whether the last result is still shown and offers "Check now". A document being built shows a progress bar outside the live region, so its moving is not read out. A view's notices show only while it is the one shown.
- **List of saves.** Base UI's Select, anchored under the status element's box and as wide as it, so it covers the tabs rather than what the status element says; at most half the screen tall, scrolling inside itself. Opened by a pointer, it keeps the focus and marks the chosen save; opened by a key, the chosen save takes the focus. Escape or a tap outside closes it and gives the focus back to the button.
- **Offer of the live tier.** Base UI's Collapsible, opening to the game's `how`. Shown only when the game has a live tier, the page is not on it, no state file has ever been written (no reply carries `Last-Modified`: one written once is the adapter installed) and the player has not kept the game to the saves tier.
- **Refresh.** The game's documents are fetched on a timer while the page is visible, when it becomes visible, on every `events` announcement and on "Check now"; a burst of reasons is folded into one more fetch. A game keeps the default poll: the timer keeps going under the stream, and a stream that has heard nothing, not even the hub's ping, for a little longer than the hub's ping interval has died unseen, as when a phone changes network, and is opened again. A reply whose body is the same as the last draws nothing again, so focus, a screen reader's place and a view's own fetch are left alone. The age, the tier, the offer and the summary draw again every second, from one clock, as does a view that calls `useLatest()`; nothing else does.

## No layout shift

**What it means.** When the view changes, between a page view and a full-screen view or between two of either, nothing in the head moves or changes size: every element inside the status element, every tab and the top of the notices keep their exact box on screen, during the change and after it. Only the status element's outline (its background, edge and shadow) changes: it spans the head as a line and shrinks to hug the content as a card. A page view's content starts at the same place below the head every time.

**How the frame guarantees it.**

1. The head is one element, `position: sticky; top: 0`, in the flow above the views, with the same children in both shapes. Nothing in it depends on the view except the outline and its own background.
2. The outline is absolutely positioned behind the status element's content and takes no space. Its width is set in pixels by script, and the change is a short Web Animations tween of that width alone; with `prefers-reduced-motion: reduce` it changes at once.
3. The content of the status element is `width: max-content` up to the head's width in both shapes, so it wraps the same way in both.
4. A full-screen view is `position: fixed` under the head, out of the flow, so it pushes nothing. Over it the head's background is transparent and lets pointers through except on its controls.
5. `scrollbar-gutter: stable` on the root keeps the space of a page view's scrollbar, so the head is as wide whether or not the page scrolls. The cost: on a desktop with classic scrollbars, a full-screen view leaves that strip empty at the right.
6. The tabs stay one row, the offer's text and the map's legend scroll inside themselves, and the list of saves is a popup out of the flow, so the head keeps one height however many views or saves a game has.
7. The head's height is published as `--frame-head` for a full-screen view to keep clear of.

**How it is proved.** `checkFrame` in `smoke/harness.mjs` scrolls a page view to its end, records the box of every element in the head, changes view, and records them again mid-animation and after it; the records must be equal to a hundredth of a pixel, both ways, at a phone's width and a desktop's. It also checks the shapes (a card over the full-screen view, a line spanning the head over the page view, the card narrower on a desktop) and that nothing animates with reduced motion.

**What it does not cover.** A change of view that leaves a phone's page shorter can bring back the browser's address bar, which moves the whole viewport, head included; a headless browser has no address bar to show it. At a phone's width a status element's content is often nearly as wide as the head, so the two shapes differ little there and the check proves less than at a desktop's.

## A game's look

The package's styles are in `@layer frame` and set layout; they paint only through these properties, which a game sets on `:root`. A game's own rules are unlayered, so they always win; it adds them for what the properties cannot say. A rule that changes a part's `display`, say to draw it as a grid, keeps the part's own alignment, such as a `justify-content: center` that shrinks the grid's column to its widest child: give the grid its columns.

| Property | What it is |
|---|---|
| `--frame-bg` | the page behind everything |
| `--frame-surface` | panels, the status element, tabs, buttons |
| `--frame-text`, `--frame-muted` | text, and quieter text (at least 4.5:1 on the surface) |
| `--frame-accent` | links and the live tier |
| `--frame-alert` | the edge of a problem notice |
| `--frame-font`, `--frame-title-font`, `--frame-size` | body type, the game's name and headings, body size (at least 16 px) |
| `--frame-edge` | a panel's border, as the `border` shorthand |
| `--frame-lines` | box-shadows drawn inside a panel's edge, for doubled lines |
| `--frame-radius` | a panel's corner |
| `--frame-clip` | a `clip-path` for every box, for cut corners or notched pixel boxes |
| `--frame-border-image` | a `border-image` for every box, for a frame drawn from a picture |
| `--frame-focus`, `--frame-focus-offset` | the dashed focus ring's colour, and its offset (negative inside a clipped box) |
| `--frame-selected`, `--frame-selected-bg`, `--frame-selected-text` | how a selected tab, the chosen save and a picked legend entry are shown |
| `--frame-lift` | the shadow that lifts a card or a popup off what is under it |
| `--frame-gap`, `--frame-width` | the spacing unit, and the widest a page grows |
| `--frame-bar`, `--frame-bar-bg` | the filled and empty parts of a bar |
| `--frame-map-bg`, `--frame-map-here` | under a map's ground, and the "here" mark |
| `--frame-map-label`, `--frame-map-label-edge`, `--frame-map-label-font` | the ink, the outline and the `font` of the labels, the crosshair and the pin's line drawn on a map |
| `--frame-map-pin` | the pin a player drops at a coordinate |
| `--frame-map-heading`, `--frame-map-turn` | set by the map, not by a look: on `map-here`, its heading on screen; on `map`, how far the map is turned |

A game cannot reach a component's class names, which CSS modules make unique. Instead every piece carries a stable `data-part` name, and every box the frame and its parts draw carries `data-box`, so a look may style boxes beyond the properties. A selected tab, the chosen save and a picked legend entry carry `aria-selected="true"` or `aria-pressed="true"`, and inside them the frame sets `--frame-line` to `--frame-selected`: a look that draws its edge with `var(--frame-line, …)` in `--frame-edge` and `--frame-lines` gets its doubled lines recoloured with no rule of its own. In the head, the harness's contrast check reads background colours, so a look whose surface is a gradient or a picture is checked against the colour under it. In a view it holds text to the same 4.5 to 1 only where both colours are known for sure, and passes over text on a picture, a gradient or a canvas, over or under anything that is not its ancestor, under opacity, a filter, a blend or a mask, under any box with a `::before` or `::after` that has a background, or dimmed as out of reach (`data-dim`, `data-locked`, `data-state="locked"`, a `level` without `data-have`, a disabled control); so a look that lays a picture over the whole page, as scanlines do, has its views' text checked by eye alone.

The status element's shape is on `status` as `data-shape` and on the root as `data-frame-shape`, each `"line"` or `"card"`, for a look that paints the head differently over a full-screen view.

The parts a look may target, by `data-part`. These names are a contract with every game's stylesheet: renaming one breaks each look that targets it without failing a build, so change one only with every game that uses it (search `games/*/client/src`), and keep this list in step with the source (`grep -ohE 'data-part"?[=:] *"[a-z-]+"' src/*.tsx`, plus the names `map.tsx` sets through `dataset.part` and the `part` passed to `Facts` and `Paned`).

- the frame: `head`, `status` (with `data-shape`), `status-outline`, `status-body`, `status-line`, `name`, `save` (the button), `save-name` (the save's name when there is only one), `age`, `tier` (with `data-tier="live"` or `"saves"`), `summary`, `offer`, `offer-trigger`, `offer-panel`, `stopped` (how long ago the live state stopped), `saves` (the list's popup), `save-row` (with `data-save`), `tabs`, `tab`, `notices`, `notice` (with `data-problem`), `progress`, `check`, `views`, `view` (with `data-fills`);
- Map: `map`, `map-surface`, `map-ground`, `map-tiles`, `map-picture` (the game's own picture), `map-marks`, `map-here` (with `data-point`, and `data-heading` when it has one), `map-tools`, `map-tool` (with `data-tool`: `zoom-in`, `zoom-out`, `recentre`, which also has `data-recentre`, `rotate`, and `pin`, with `data-pinned` while there is a pin), `map-legend`, `map-here-entry`, `map-kinds`, `chip` (with `data-kind`), `chip-name` (which a look may hide on a narrow screen: the chip's `aria-label` keeps the name), `map-icon`, `map-count`, `map-note`; with coordinates, `map-readout`, `map-row`, `map-row-name`, `map-row-at`, `map-row-far`, and the pin's popup `map-pin`, `map-pin-title`, `map-pin-field`, `map-pin-wrong`, `map-pin-go`, `map-pin-clear`. `map-marks` carries `data-markers` and `data-labels`, how many it drew, and `data-edges`, where it drew each marker kept at the edge, for smoke tests, which cannot see into the canvas;
- Collections: `collections`, `collections-total`, `collections-section`, `collection`, `item` (with `data-done`), `item-head`, `item-name`, `item-count`, `bar`, `members`, `member` (with `data-found`), `slot` (a member's icon), `item-note`, `collections-note`, `spoilers`, `switch`, `switch-thumb`;
- the detail a tap opens, in Collections and Inventory: `detail`, `detail-name`, `detail-close`, `detail-text`, `facts`, `detail-picture`;
- Inventory: `inventory`, `inventory-headline`, `inventory-section` (with `data-section`, the section's name as a slug, and `data-layout`), `things`, `thing` (with `data-held` and `data-dim`), `thing-head`, `thing-name`, `mark`, `thing-count`, `meter` (with `data-kind`), `meter-name`, `meter-value`, `meter-bar`, `facts`, `slots-group`, `slots-name`, `slots`, `slot` (with `data-thing` when it opens a detail), `thing-note`, `inventory-note`;
- Quests: `quests`, `quest-lists`, `quest-list`, `quests-empty`, `quest-group`, `quest`, `quest-row` (with `data-state`, `data-tracked`, `data-main`), `quest-mark`, `quest-name`, `quest-line`, `quest-tag` (with `data-tracking`), `quest-count`, `bar`, `quest-detail`, `quest-detail-name`, `quest-about`, `objectives`, `objective` (with `data-current`, `data-done`), `objective-tag`, `quest-text`, `pane`, `pane-hint`;
- Character: `character`, `headline`, `headline-item` (with `data-id`), `character-about`, `traits`, `trait` (with `data-id`, and `data-done` when its bar is full), `trait-name`, `trait-value`, `trait-progress`, `trait-note`, `trait-tag`, `bar`, `tree`, `tree-text`, `steps`, `step` (with `data-locked`), `step-head`, `step-name`, `lock`, `step-needs`, `branch` and `bridge` (each with `data-state`), `joins`, `twigs`, `perk` (with `data-state`, `data-large`), `rank`, `perk-detail` (with `data-state`), `perk-detail-head`, `perk-about`, `levels`, `level` (with `data-have`), `level-name`, `level-text`, `character-note`, `listing` (with `data-section`, its name as a slug), `listing-row` (with `data-icon`), `listing-icon`, `listing-value`, `listing-name`, `listing-note`, `pane`, `pane-hint`;
- Links: `links`, `links-intro`, `links-list`, `link-item`, `link`, `link-host`.

## The parts

Each part draws a plain description that the game's client makes from the hub's documents, and is imported from its own entry: `@gbsp/frame/map`, `/collections`, `/inventory`, `/quests`, `/character`, `/links`. Base UI is used for what a player operates (tabs, the list of saves, toggles, popups); the rows of a long list are plain buttons that draw again only when their own entry changed, so a list refreshed every second costs a phone little ([ADR 0012](../../docs/adr/0012-the-frame-is-preact-components.md)). Keep a description the same object while nothing in it changed, and make a new one when something did: an icon is compared by its component and props.

### Map

`<MapPart map={description} onPick={(kind) => ...} />`

The ground is either a `Picture` the game draws, one world unit to a pixel, or `Tiles` from the hub's pyramid, with the corner and size of the square it covers in world units; a failed tile is asked for again a few seconds later. World units grow right and down: a game whose y grows north hands the part `-y`. Keep the picture the same object while it is unchanged, or the part draws it again.

Drag, pinch and the wheel pan and zoom; the surface is a `role="application"` that takes arrow keys, `+`, `-` and `0`; the tools zoom and recentre on `here`, or show the whole map when there is none. The legend is Base UI's ToggleGroup. With `legend: "pick"`, the default, pressing a chip picks its kind out and dims the others; the pick is kept in the fragment as `pick=`, and `onPick` hears each change, the first included, so a game can redraw its ground to match. With `"show"`, each chip shows or hides its kind, and the hidden are kept as `hide=`.

For a live map the description takes more, all of it optional:

- **Following.** A `live` here is where the player is now: the map starts on it at `closeUp` and follows it, until the player drags the map by more than a few pixels or goes to a pin; the recentre tool is then unpressed, and pressing it follows again. Zooming keeps following. When a live here appears, as when the player enters the world, the map goes to it close up, wherever the player had moved it. A here that is not live opens close up too when there is a `closeUp`, and the map goes to it when it moves, as when another save is chosen; without one, the map opens on the whole ground and stays where the player left it.
- **Gliding.** Here and every marker with an `id` glide to their new place over the time the last update took, so a position written once a second moves smoothly; a jump farther than a small share of the map is drawn at once.
- **Turning.** With a heading, `map-here` turns with it (the default look draws an arrow; a look can draw its own mark there), and a rotate tool turns the map so the heading is up. Its arrow turns with the map, so it is also the compass. Markers stay upright, and a kind's `paint` gets its marker's heading plus the map's turn.
- **Coordinates.** With `coordinates`, every place the map shows or reads goes through them, so a player reads and types coordinates in the game's own terms and order. The map then has a readout (here, `places`, the pin, and the view's middle with a crosshair while not following) and a pin tool, Base UI's Popover, with a field per axis. The pin is drawn with a dotted line from here and kept on the device for the game, since it is a place in the world, not in a save.

### Collections

`<CollectionsPart collections={description} />`

What the player has found out of what there is, in sections. A collection is a row with a count, and a bar when it has a total, and opens to its members, a grid of their icons (`grid`) or smaller collections (`parts`); what the player opened stays open across refreshes. A member's icon with a `detail` opens it in a popover. A member the game keeps hidden until found is given with no `name`.

`spoilers` puts Base UI's Switch at the top, remembered on the device. While it is off, a member that is not found but has a name is left out of the page altogether, not hidden, and a collection left with no members is a plain row. A member with no name is never behind the switch.

### Inventory

`<InventoryPart inventory={description} />`

What the player holds, in sections, under a `headline` of what is counted rather than held, such as money. A section's `layout` is `rows` (a name and a count to a line), `cards` side by side, two to a phone (a weapon and its numbers), or `slots`, a grid of icons. A thing's icon in a slot opens its detail; with no icon, a slot shows the name. An icon beside a thing's name that opens nothing is hidden from a screen reader, which hears the name once. The game draws an icon whole, so what sits in a slot's corners is the game's. A meter's bar paints with `--frame-bar`, which a look sets per `[data-kind]`. A section that applies only now, such as what a shop offers, is named so a look can mark it by `data-section`.

### Quests

`<QuestsPart quests={description} />`

A quest log. With more than one list, the lists are Base UI's ToggleGroup, each with its count, and one is always chosen. One quest is open at a time, the tracked one at first: under its row on a phone, and from 900 pixels wide in a pane beside the list that sticks under the head. A quest with no `detail` is a plain row, and a log where none has one has no pane, so its list takes the whole width, as a list of challenges with `progress` does.

### Character

`<CharacterPart character={description} />`

A `headline` of numbers, traits with a value each, the tree of perks that hangs off the chosen trait, and `lists` such as skills. A trait with a tree is a Base UI Toggle in a ToggleGroup, and choosing one shows its tree and closes any open perk; a trait without one is a plain tile. A trait whose `progress` is full (`done` at least `total`, so a top level with a total of 0 counts) carries `data-done`. Perks open one at a time, under themselves on a phone (across the whole row, for a perk among those under another) and in a pane when wide. A list that applies only now, such as perks on offer, is named so a look can mark it by `data-section`.

### Links

`linksView(links)` is a whole view named Links; `<LinksPart links={links} />` draws the same list into a view of a game's own. Each link opens in a new browser tab, only `http` and `https` addresses are taken, and the view says the pages are other people's. Nothing is fetched from those sites, not even an icon. Prefer pages that spoil nothing on arrival, and say in the note when the pages past them do.

## Base UI on Preact

Base UI tests only React. The frame's smoke test drives every Base UI piece the package uses (Tabs, Select, Collapsible, ToggleGroup, Toggle, Popover, Switch) on Preact, by pointer and by keyboard, so an update that breaks one fails there; `@base-ui/react` is pinned to an exact version for the same reason. Before moving it, run `pnpm smoke` here and in every client. If Preact stops working, a client can drop the aliases and run on React, with nothing else changed.

What the frame already works around, and must keep doing:

- A Base UI popup reopened while it is still closing is the same popup, and on its next close gives the focus back to nothing. So a popup shared by many buttons, as the detail is, is keyed afresh for each opening (`src/detail.tsx`).
- Base UI hides the tab panel it leaves only after a frame in which both show, which would move the page; the frame hides it at once (`src/frame.tsx`).

What trips a smoke test:

- Base UI opens some things on the pointer's press: `page.click` sends a real press and release at the element's middle, and an element's `click()` does not open the list of saves.
- Under Preact, an Escape pressed straight after a popup opens is ignored. Wait for the popup to settle before pressing keys in it: `data-open`, no `data-starting-style` or `data-ending-style`, and the focus inside it, as `settled` in `smoke.mjs` does. Do not retry, and do not sleep a fixed time.
- Base UI keeps a closed popup in the page until it has finished closing: check `data-open` or `checkVisibility()`, not whether it is there.
- A redraw lands a moment after the event that caused it, and a map draws on the next animation frame after that; after `page.size`, the layout and the status outline's width land after the call returns. Wait for what you check with `until` rather than reading straight after.
- `page.click` scrolls its target only to the nearest edge, which on a long page view can leave it under the sticky head, so the press lands on the head. Scroll the page to where the target is clear first.
- A map's tiles in a smoke test should be PNG bytes, which the harness sends as they are when `body` is a Buffer. SVG tiles draw slowly enough to stall the page past the status outline's change of shape, and the head check then fails.
- `checkFrame` reads the outline's animation 60 ms into its 200 ms change of shape. On a busy machine the read can land after the change has ended, and "the outline's width does not animate" fails with nothing wrong: run it again before blaming a change, and say so in a report.
- `checkFrame` compares the head in two views, and the notices count only while they hold something: run it while no view says `<Nothing>`, or the notices show in one view and not the other.
- `Page.addScriptToEvaluateOnNewDocument`, to change the page before its first script runs, does nothing until `page.send("Page.enable")`, which the harness does not send.
- `innerText` breaks a flex row's children onto lines of their own; compare `textContent` for a number and its name.

## The smoke harness

`@gbsp/frame/smoke` is what every client's `smoke.mjs` is built on, from `smoke/harness.mjs`.

- `start({ dist, handle })` serves the built client and the replies `handle(url)` returns, on a port the system picks, opens it in headless Chromium and returns `{ page, hub, stop, origin }`. It serves the client under a folder, as the hub serves it under `/<id>/`, and gives `handle` each URL without it. Before it opens the page it refuses a client that breaks the workspace's rules: one that imports from or depends on another client, imports Preact's names where React's belong, has React itself installed, names another version of Preact than the frame's, carries a lockfile of its own, or does not take its build settings from `@gbsp/frame/vite`. A client's own smoke builds it before `start` runs, and a build that breaks one of these fails in the build's words, so the frame's smoke, which `pnpm -r smoke` runs first, refuses the same for every client. `hub` stands in for the hub: `hub.down` drops every document's connection, and `events` is an open stream that pings as the hub's does, on which `hub.announce(name)` announces a state file and returns how many pages heard it, so a test that has just loaded a page waits with `until(() => hub.announce("state"))`.
- `page` drives the browser: `run` (an expression in the page), `shows` (text the page holds, ignoring case, for `until`), `view` and `selected` (tabs by name), `click` (a real pointer press), `key`, `size` (a phone below 900 wide), `refetch`, `reload`, `sideways` (fails if the page scrolls sideways), `shot`, and `send` for any DevTools command.
- `checkFrame({ page, hub }, { fill, page })`, with a view that fills the screen and one that needs the page, by tab name, is what every client on the frame passes: views named with the glossary's words, the tabs' order and keys, the remembered view, text size, control heights, contrast in the head and in each view, the two shapes with nothing moving, reduced motion, no sideways scrolling at 360 wide in any view, the notice when the hub cannot be reached, and no faults. A game with no view that fills the screen leaves `fill` out.
- A fault is a console error, an uncaught exception or rejection, or anything asked of another origin, since the hub is on a home network that may have no internet, or outside the page's folder, as a URL that starts with `/` is. `page.faults` holds every one since the browser opened, across reloads; a test calls `page.clean()` at its end, and one that makes a fault on purpose takes it out of `page.faults` first. A test that ends without having run `checkFrame`, or with a fault since its last `clean()`, fails as it exits.
- `SMOKE_SHOTS=<folder>` keeps a screenshot of each `page.shot`, and `CHROMIUM` picks the browser.

## Publishing

The package is private, and kept so that it can be published on any day ([ADR 0012](../../docs/adr/0012-the-frame-is-preact-components.md)). Inside the workspace it has no build step: `exports` point at the source, and each component imports its own stylesheet. `publishConfig.exports` point at what `pnpm library` builds into `dist/`: one module per entry with React's names and Base UI left as imports, their types, and one stylesheet, `frame.css`, which a user imports once. `smoke/library.mjs` checks that build on every `pnpm smoke`. `peerDependencies` name `react`: a React user needs nothing more, and a Preact user points React's names at `preact/compat`, as `vite.mjs` does. Taking off `private` and choosing a licence are the owner's steps.
