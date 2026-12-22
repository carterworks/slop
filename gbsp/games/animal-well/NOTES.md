# Animal Well: tiers

## Saves tier: served

For each of the three slots: the parts of the map the player has seen, with the player's own stamps and pencil lines drawn on it, and counts of what has been found. Picking out one kind of stamp across the whole map is the one thing it does that the game cannot. It is read from the game's one save file, `AnimalWell.sav`, whose layout came from two open save editors and was checked in the game in November 2026. Nothing unfound is named or placed.

**The game writes the save only at a telephone.** Walking, opening the map or inventory, placing a stamp, drawing, loading a slot and quitting write nothing; changing options, and starting, copying or erasing a slot, were not tried and may write it. So this tier is always as old as the last telephone, which is why it is a notes board and not a live map. Both this and the pencil and stamp layout were found in minutes by watching the file in a throwaway profile: a loop copied the save each time its modification time changed, and the copies were diffed.

One open editor reads the seen map a byte late, which still draws a plausible map, shifted by eight tiles. The real-save test checks rules the real data must meet, so that a wrong offset fails there. The pencil layer's place was settled by drawing a line ending at a known spot and comparing the game's map with the bitmap at both candidate offsets. Health is left out: the save's number did not match the hearts on screen. Steps, deaths, hits and play time are served from where two editors agree they are, with no game screen to confirm them.

## Live tier: not built, and advised against

The game has its own engine, no mod loader, no scripting and no setting that makes it write state while playing. The only route is a compiled adapter that reads the save data out of the running game's memory, as a community template for a hex editor does, and writes state files. It would be a plugin for a generic loader someone else ships, which the player installs as a need (ADR 0010), rest on a byte pattern taken from the game's executable, and break with game updates.

## Copy protection

From PCGamingWiki and the Steam forums, November 2026: no Denuvo and no anti-cheat. On Steam it is free of DRM. Check again before trusting this after a big update.
