# Checking Big Walk in the game

Steam app 1478500. The owner's scripts for driving it from Hyprland; they do not record or compare, so follow the `in-game-check` skill for the lock, the records and the compare. They need the `big-walk` dev shell, a 3440x1440 window (`enter-world.sh` clicks blind), Steam running, the game not running and the screen lock for 1478500; `launch.sh`, `enter-world.sh`, `check.sh` and `key.sh` (and so `press.sh`) need `GBSP_SCREEN_TOKEN`.

Big Walk's test save is the owner's: on the owner's PC it is named `c&w`. `c&a` is the owner's real progress and must never be loaded. The adapter is a BepInEx mod, loaded through a DLL override (`winhttp`), which does not load under `tools/game/launch.sh`; so the check runs on the real profile, through these scripts. They find the game, its saves, the prefix Steam runs it in and the Proton build that last ran it from Steam's records, through `tools/game/app.sh` and `tools/game/proton.sh`; `GameDir` and `SaveDir` name other folders and `PROTON` another build, but `launch.sh` always runs the game in the prefix Steam made for it.

```sh
nix build
./result/bin/gbsp adapter                      # the report; "differs" means the installed adapter is older
./result/bin/gbsp adapter install big-walk
./result/bin/gbsp -port 8787 &                 # check.sh expects the hub here
GBSP_SCREEN_TOKEN=<token> nix develop .#big-walk -c games/big-walk/tools/check.sh "c&w" <scratch>/client.png
```

`check.sh` restarts the game and enters the world on that save with `enter-world.sh`, which finds the save's place in the Host Game list from the save files' times and refuses one not among the three on screen. Before any key that moves the player, it confirms that the one save rewritten since the launch is that one, and otherwise closes the game and stops. It prints a PASS or FAIL line for each check and leaves the game running: close it with `tools/game/close.sh 1478500` and stop the hub.

The compares should then show only: `c&w`'s `.sav.bak` and `.sav` (rewritten seconds apart as the game enters the world), the game's logs turned over in its saves folder, and in the install folder BepInEx's logs, cache and config and the adapter's files in `BepInEx/config/minimap`.

BepInEx's console window has the game's window class, so `tools/game/shot.sh` captures it: use `shot.sh` and `press.sh` here, which find the game's window by its title.

What `check.sh` cannot tell you:

- **Whether the picture matches the game.** Its screenshot is taken at page load, usually before the map tiles draw. Take a later one, `nix develop -c node tools/page-shot.mjs http://localhost:8787/big-walk/ <scratch>/late.png 412x860 7`, and look at it.
- **Whether the facing direction is right.** Hold `s` with `GBSP_SCREEN_TOKEN=<token> games/big-walk/tools/press.sh s 2.5` and compare the direction the position moved with `yaw` in `big-walk/state`: walking backward moves exactly opposite to it. `w` is often blocked by a wall.

## In a throwaway profile

To watch the saves without touching the owner's, `tools/game/launch.sh -c "AppData/LocalLow/House House/Big Walk"` copies every save, the owner's real progress included: delete the copies you will not load as soon as `launch.sh` returns, before opening Host Game. The adapter does not load there. A new game needs a name and a password before its Continue does anything. In the first room `press.sh` moves the character though the prompt stays up. Walking out of the first room in a save that has never walked writes the save at once, which is the cheapest progress to watch for.

## Steering by hand

`yaw` in `big-walk/state` is `atan2(dx, dz)`, so walking forward moves along (sin yaw, cos yaw); `wlrctl pointer move 100 0` turns about 50° clockwise. Walking into a wall shows only a flat colour, so take a screenshot after each step. From `c&w`'s start the way out of the first room is not straight ahead.

## Memory

- Big Walk under Proton, with other agents building, pushed the PC low enough that the kernel began killing other sessions' processes within a minute of entering the world. Check `MemAvailable` in `/proc/meminfo`, and that no one else is building, before taking the lock, and close the game at once if a "Memory Shortage Avoided" notice appears.
- **Reading the data file.** A general tool that loads the whole data file took over 7 GB and was stopped by the kernel, with the game that was open and the agent that ran it. Read it with the reader in `games/big-walk/unity`, which takes only the objects asked for, and never while the game is open.
