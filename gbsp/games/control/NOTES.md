# Control: tiers

## Saves tier: served

A checklist of collectibles: for each kind, how many are found out of how many there are, and, when the player asks, the titles still missing. The game itself shows only how many were found. It is read from the save slots and the game's own data packs, found through Heroic's records for the GOG copy, and is as old as the last save. Checked against the game's Collectibles tabs in November 2026.

Not done: where a missing item is (that needs the world's entity file decoded; see below), names in languages other than English, and the game's own order for the categories (its tables do not give one).

## Live tier: not built

The game has no loader for mods that run code, only for replaced files. A live tier would need a generic loader someone else ships, as a need the player installs, and a compiled adapter of GBSP's as a plugin for it (ADR 0010), reading the game's state out of memory. Nothing was tried.

## What is known of its files

Found in November 2026 on the GOG copy (Heroic's version "1.32 GOG"), for whoever takes this game plugin further. Nothing here was documented publicly at the time: no save editor reads these files, and the one community tool for the archives reads only their table of contents. What the reader reads, its code describes; this is the rest.

### Saves

`Documents/My Games/Control/Saves` under the profile folder (the GOG copy). The Steam copy keeps its saves in Steam's own folder instead, which GBSP never reads.

- One save per slot, `savegame-slot-NN_<suffix>`. Slot 00 is what Continue Game loads; slots 01 and up are what Mission Select offers, in its order: on the owner's PC they matched slot for slot, saved weeks apart in slot order, with collectibles rising slot by slot. There is no manual save and no load-game screen. Whether the game ever leaves a gap in the slots, and what Mission Select then shows, has not been seen.
- A slot is one file per area of the world the player has been to, plus `_persistent` (the player), `_global` and `_meta`. `preferences_data` holds settings, the game's language among them, in a layout not known.
- `_meta` was the same in every slot and carries no time, mission or play time. No play time was found anywhere.
- The area files and `_persistent` are little-endian and uncompressed, with no checksum seen: a header naming the area, then components sorted by a 64-bit id, each with a size. Every component seen starts with a u32 version and then `0, 5, 2, 1`. An id's low 14 bits are a type tag shared by ids of the same kind of thing (a collectible, a Control Point, an item).
- `_global` has another layout and holds the world's state names as text.

**How the layouts were found**: note numbers the menus show for one save (Source, ability points, a count per collectible category) and search the save for each as a 32-bit integer. That found the progress component in minutes, and the numbers beside it, a list whose length was the sum of the menu's counts, showed its layout, which was then checked to parse every save on disk to its last byte. Source and ability points, and the collectibles' count per category, were checked against the game's menus for one save; the rest of the component is unchecked, and ends in a few hundred bytes not understood.

**The inventory** is another component of `_persistent`, of stacks of `{u32 4, u64 item, u32, f32, u64, u32 count}`. The counts of the Assets tab's materials are among them, but telling a material from a mod, or naming either, needs the game's item definitions.

### The game's data

`data_packfiles/` holds the packs, with the collectibles table in the generic pack and string tables (one general, one per mission) in each language pack. Checked: one save's collected ids, counted by category, gave exactly the counts of the game's Collectibles tabs, the category names are the tabs' names, and in one tab the group names and every title found matched the game's list word for word. Whether every collectible in the table can be found in the game is not checked, since the game shows no totals.

- **The tabs' order** is not in the collectibles table, whose records start with another category, nor in the string table. The only place found that names the categories together is the menu's own `hud.ui`, a binary layout not decoded, where the category icons appear in one run under names that are not the categories' keys. The hub sorts categories by name instead.
- **Where each collectible lies** is not in the table: of five ids sampled, only one appears in the world's entity file, so placing them needs that file decoded.
- **Missions, materials and mods** would need their own tables, found the way the collectibles' was: take ids from a save, search the packs' contents for their upper six bytes (the lower two carry the type tag), map each hit to a file through the tables of contents, and read that file. One pass over the generic pack takes minutes.

## Copy protection

From PCGamingWiki and the Steam forums, November 2026: no Denuvo and no anti-cheat. Control Ultimate Edition on Steam (app 870780) uses Steam's own DRM and needs Steam running; the GOG copy is free of DRM. Check again before trusting this after a big update.
