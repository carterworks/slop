# Noita: tiers

## Live tier: served

The adapter, a Lua script in `mods/gbsp` that the game runs itself as a mod, with no mod loader, writes the run in progress to `mods/gbsp/live.json` about once a second while playing: every wand with its stats and spells, the perks held, health, gold, flasks, and what is on offer at shops and perk altars. The player must turn it on in the Mods menu and allow unsafe mods, because the game lets only unsafe mods write a file; that setting gives every installed mod full access to the PC, and the README says so. Checked in a throwaway profile in November 2026.

What is on offer at a shop or a perk altar is shown only while the player is beside it, as the adapter reports only what is near. It is not a view of its own and must not become one: outside the place it is on offer, knowing it would be knowing more than the game shows.

Not seen in the game: a place name below the surface, whether a wand's capacity counts its always-cast spells, flasks for sale, and a polymorphed player.

## Saves tier: served

Which spells and perks the player has discovered, in the Collections view, with names, descriptions and icons read from the game's data when the hub runs. Its main use during play is the "New" mark the live tier's views put on shop spells the player has never found.

Left out, and why:

- **Enemies.** The readable per-enemy statistics files disagree with the game's Progress screen (more enemies in the files than the screen shows, and not the same ones). The game uses an encrypted file for that screen. Decoding it is the way to serve enemies; serving the readable files would be a guess.
- **Past sessions.** Readable, and removed: a list of past play sessions helps nobody during play. A session file is written at each save and quit as well as at a death, so they are sessions and not runs.

The table reader for the game's Lua data does not follow a function a script defines and then calls to change a table. The real files do not do that; a mod could.

## Copy protection

From PCGamingWiki and the Steam forums, November 2026: no Denuvo and no anti-cheat. On Steam it is free of DRM. Check again before trusting this after a big update.
