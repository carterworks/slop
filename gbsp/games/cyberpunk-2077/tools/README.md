# Checking Cyberpunk 2077 in the game

Steam app 1091500. There is no scripted check; follow the `in-game-check` skill, in `nix develop .#drive` or `nix develop .#cyberpunk-2077`.

## The main menu only

To look only at the main menu, launching through Steam on the real profile is enough:

```sh
GBSP_SCREEN_TOKEN=<token> tools/game/steam-launch.sh 1091500 --launcher-skip -skipStartScreen
```

The game rewrites `EnabledMods.json` and `HDRUserSettings.json` on every start, and Steam rewrites `steam_autocloud.vdf`: the compare shows them, and the saves must not change.

## Loading a save, or checking the adapter

Cyber Engine Tweaks (CET) and the adapter live in the install folder and must never go into the owner's, so run a copy of the install (the `in-game-check` skill, "Running from a copy of the install") with a throwaway profile. Unpack CET's release zip into the copy, then launch:

```sh
W=~/.cache/gbsp-drive/<who>; GBSP_SCREEN_TOKEN=<token> WINEDLLOVERRIDES='winmm,version=n,b' tools/game/launch.sh -i $W/install \
  -c "Saved Games/CD Projekt Red" -c "AppData/Local/CD Projekt Red" -e bin/x64/Cyberpunk2077.exe 1091500 $W -- --launcher-skip -skipStartScreen
```

- `WINEDLLOVERRIDES` set in `launch.sh`'s environment reaches Proton, so CET loads with no launch option. Copying `AppData/Local/CD Projekt Red` brings the owner's settings and shader pipeline cache, which spares a long shader compile.
- **CET's first start** asks for an overlay key over the intro video: click its "Unbound" button with `games/big-walk/tools/click.sh 1824 766` (at 3440x1440), then `GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 1091500 F10`. F10 then opens and closes the overlay. Its "Reload all mods" button, at about (2450, 128), reloads a changed script without a restart: warp there with `hyprctl dispatch 'hl.dsp.cursor.move({ x = 2450, y = 128 })'`, `wlrctl pointer move 2 0`, wait 0.3 s, then `wlrctl pointer click left`; without the wait the click is lost.
- Point a hub at the copy, `{"games": {"cyberpunk-2077": {"install": "<the copy>", "profile": "<the throwaway profile>"}}}`, install the adapter there with `gbsp -config <file> adapter install cyberpunk-2077`, and run `GBSP_CYBERPUNK_LIVE_DIR=<the copy> go test ./games/cyberpunk-2077 -run TestRealLiveState` while V is in the world. Ground truth for `live` is the HUD's objective and the game's map (`key.sh 1091500 m`).

## Comparing the documents with the game

Open the journal, character and map screens for the same save (below), and compare them with `quests`, `character` and `map` from a hub on a spare port: counts first (the journal's filter chips show how many entries each list has), then titles in order, then one tooltip word for word.

## Capturing its screens

Through Steam, for the menus only (to load a save, run a copy as above):

```sh
GBSP_SCREEN_TOKEN=<token> tools/game/steam-launch.sh 1091500 --launcher-skip -skipStartScreen
timeout 30 tail -f /dev/null
GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 1091500 space 0.3    # skips the intro video
GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 1091500 escape       # "Skip for now" on the account prompt, if it shows
GBSP_SCREEN_TOKEN=<token> tools/game/key.sh 1091500 escape 1.5   # "Reject all" on the telemetry prompt, if it shows; it needs a hold
tools/game/shot.sh 1091500 <scratch>/menu.png
```

- **The game keeps its own cursor** and follows only relative motion, so `wlrctl pointer move DX DY` moves it and a compositor warp does not. It starts at the centre of the screen. Find it in a screenshot, work out the offset to the target, move, take another screenshot, then `wlrctl pointer click left`. Scroll a list with `wlrctl pointer scroll 400 0`.
- **Move the cursor in small steps.** One `wlrctl pointer move -972 -152` was ignored; twelve moves of about 80 pixels with 50 ms between them got there.
- **To load the newest save**, in a throwaway profile: move to Continue on the main menu and click, wait about 50 s, then `key.sh 1091500 space 0.3`.
- **Open the journal at once** with `key.sh 1091500 j`, so the game is paused. `key.sh 1091500 1` and `key.sh 1091500 3` step through the top tabs (map, character, journal). On the character screen a click on an attribute opens its perk tree, `key.sh 1091500 d` steps to the next tree and `key.sh 1091500 escape` goes back. Holding `f` there spends a point: do not press it. Each `key.sh` needs `GBSP_SCREEN_TOKEN=<token>` before it.
- **Close with `tools/game/close.sh 1091500`** from a menu. Nothing is saved.
- **Nothing here holds a mouse button**, and the map places a pin only on a held click. With Cyber Engine Tweaks in a copy of the install, a script can do it instead (`../NOTES.md`, the probe mod).

## Checking the Kraken decoder

`oracle_digests.py` writes SHA-256 digests of decompressed archive segments using the `ooz` reference decoder. The Kraken tests in `games/cyberpunk-2077/kraken` compare the Go decoder against those digests when `GBSP_KRAKEN_ORACLE_DIGESTS` names its output, which stays out of the repo because it is taken from the game's files. Its docstring says how to run it.
