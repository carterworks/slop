# GBSP

Gaming Browser: Secondary Projection. A second screen for PC games: a game's live and last-known state, shown in a browser on the local network.

## Language

**Hub**:
The always-on program that holds game state and serves it to clients.
_Avoid_: Server, daemon, console

**Core**:
The part of the hub that knows nothing about any particular game.

**Game plugin**:
Everything specific to one game: the part of the hub that understands it, its client and, if it needs one, its adapter.
_Avoid_: Cartridge, finger, plugin on its own

**Owner**:
The person who keeps one game plugin working and checks it against the real game.
_Avoid_: Maintainer, author

**Adapter**:
What GBSP adds to a game so that its state reaches the hub: usually a mod running inside the game, sometimes only a settings file.
_Avoid_: Mod

**Adapter files**:
The files GBSP places in a game's folders to install an adapter.
_Avoid_: Game change, mod files

**Declarations**:
Hand-written source naming the parts of a game's code that an adapter calls, so the adapter compiles without the game.
_Avoid_: Stubs, shims

**Need**:
A step an adapter depends on that GBSP cannot do by placing a file, such as installing a mod loader or setting a Steam launch option. GBSP checks it where it can and tells the player what to do.
_Avoid_: Requirement, dependency, prerequisite

**State files**:
The files an adapter writes for the hub to read.
_Avoid_: Adapter files, adapter output

**Source**:
A place a game plugin reads a game's state from. One game may have several.
_Avoid_: Transport, feed

**Tier**:
How much a game plugin asks of the player for what it shows. The live tier comes from an adapter, about once a second. The saves tier comes from files the game writes anyway, with nothing installed, and is as old as the last save. A tier that is not built has notes: what was tried, why it did not work and what to try next.
_Avoid_: Level, mode, quality

**Reader**:
The part of a game plugin that turns a game's files into documents for the hub to serve; it has no routes of its own.
_Avoid_: Parser, handler

**Client**:
The page a person opens in a browser to see a game's state.
_Avoid_: Projection, frontend

**View**:
One of a client's pages, reached by its tab. A view that shows the same kind of thing has the same name in every game: the names are listed under [Views](#views).
_Avoid_: Tab, screen, page (for a view)

**Frame**:
What every client shares around its views: the status element, the views' tabs, notices and the offer of the live tier.
_Avoid_: Shell, chrome, layout

**Install folder**:
The folder a game is installed in.
_Avoid_: Game dir, root

**Profile folder**:
The user profile folder a game runs under: the player's own on Windows, the one inside the prefix under Proton or Wine.
_Avoid_: Prefix, Proton prefix

**Launcher**:
A program a game is installed and started through, such as Steam, Epic or GOG. GBSP reads a launcher's records to find a game and never requires one.
_Avoid_: Store, platform

## Views

The names of clients' views, in the order their tabs appear. Before naming a view, look here. If a word here means what your view shows, use it, whatever the game calls it. If none does, add a word and its meaning here in the same change; the list is open. Something that matters only now and then, such as what a shop offers while the player stands in it, is not a view: show it inside the view it bears on, while it applies.

**Map**:
Where things are: the player, what they are heading for, what they have marked.

**Quests**:
What the game is asking the player to do, and how far along each is: jobs, missions, challenges, objectives.

**Character**:
What the player's character is: level, traits, skills, perks, health.

**Inventory**:
What the player holds and can use: items, equipment, currencies, materials.

**Collections**:
What the player has found or unlocked, out of what there is.

**Links**:
Other people's pages worth having beside the game: a wiki, a map, a calculator. They open outside GBSP.
