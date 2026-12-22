# Checking Deep Rock Galactic in the game

Steam app 548430, Unreal Engine 4.27, run under Proton. There is no adapter. Follow the `in-game-check` skill, in `nix develop .#drive`.

The saves are under the install folder, `FSD/Saved/SaveGames`, and the game rewrites its player save and two backups within 20 seconds of starting, at the title screen, before any input. So even the title screen is unsafe on the real install: run it from a copy, whose saves are the owner's as they were.

```sh
W=~/.cache/gbsp-drive/<who>; mkdir -p $W && cp -a "<install folder>" $W/install && GBSP_SCREEN_TOKEN=<token> tools/game/launch.sh -i $W/install 548430 $W
```

Point a hub at the copy, `{"games": {"deep-rock-galactic": {"install": "<the copy>"}}}`, and compare `progress` with the character selection screen (each class's level) and its Season Challenges panel (texts word for word, progress in order).

## Reaching its screens

Each key goes through `GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 548430 <key> [SECONDS]`.

- **Title screen**: `space` continues. The game has already written its save by then.
- **Info screen** (patch notes, Mods, Continue): the game draws its own cursor and follows only relative motion, starting at the centre of the screen. Continue is at the bottom right; on the owner's 3440x1440 screen `games/big-walk/tools/click.sh 3172 1346` clicked it, since the cursor had not moved yet.
- **Space Rig, personal quarters**: you stand facing the corridor. The Character Selection terminal is ahead on the right: `w` held 1.2 seconds, `wlrctl pointer move 590 30`, then `e` held 0.3 seconds opens it. Turning depends on mouse sensitivity, so take a screenshot and correct with `wlrctl pointer move DX 0`.
- **Character selection**: each class's level shows on its badge. Season Challenges is at the bottom left: move the cursor there with `wlrctl pointer move` (it highlights when hovered) and `wlrctl pointer click left`. Hover, never click, on a class or a loadout letter: they change the save's choices.
- **Escape** opens the pause menu (Status, Options and the rest). Escape again closes it.
- `tools/game/close.sh 548430` from a menu ends the game without saving anything more.

The season's level is shown at the season terminal in the Space Rig's main hall, which has not been reached yet.
