---
name: in-game-check
description: Check a game plugin against the real game on the gaming PC - take the screen lock, launch the game against a throwaway copy of its saves (or the owner's test save), verify what the hub serves, close it and show the real saves were not touched. Use after changing a game plugin, its adapter or how core serves it, after a game update, before moving a game's "last checked" date, and before launching any game for any reason.
---

# Checking a game plugin in the real game

You may launch a game and install its adapter to check your work, without asking. The agent that owns the game plugin does the check itself, not a worker, and leaves the PC as it found it.

- The scripts are in `tools/game/`, and each starts with its usage. Run them only inside `nix develop .#drive`, or the game's own shell, which has the same tools. Outside it they do not stop on a missing tool: it prints an error and the next line runs.
- Steam must be running. If it is not, stop and report: agents never start or stop Steam.
- Read the game's `games/<id>/tools/README.md` before you launch: its saves folder, keys, whether it runs from a copy, and what its compare should show. Its `NOTES.md` says what is known of its files and its protection.

## Before a game's first launch

A throwaway profile is safe only for some games. Check these from the game's PCGamingWiki page, searching by title, before making one, and write what you found in the game's `NOTES.md` with the date:

1. **Activation limits.** A game that counts activations, as Denuvo does, sees each new prefix as a new PC and allows only a few a day; too many lock the owner out of their own game for a day. Look for "activation limit". If it has one, make no throwaway prefix: use [the fallback](#when-a-game-will-not-start-outside-steam), since `launch.sh` refuses only the app ids on its list.
2. **Cloud saves.** The page says how the game syncs. If its saves go through Steam's cloud interface instead of files, a throwaway prefix does not move them: stop and ask the owner.
3. **Where it saves.** If its saves are under the install folder, a throwaway profile does not move them: run it [from a copy](#running-from-a-copy-of-the-install).

## The procedure

A shell variable set in one call is gone in the next: run each block below in a single shell call, and put `GBSP_SCREEN_TOKEN=<token>` on each line that needs it.

1. **Take the screen lock.** There is one screen, and other agents launch games too.

   ```sh
   tools/game/screen-lock.sh take <who> <appid>   # <who>: your branch or agent name, no spaces
   ```

   If another agent holds the screen, it waits a while and then fails; try later or do other work. It prints a token, once: pass it as `GBSP_SCREEN_TOKEN=<token>` to each script whose usage asks for it, and never write it where another agent can read it. Taking the lock again does not renew it; the launchers do.
2. **Record the saves folder, the install folder and the whole profile folder.** A game can write in any of them. For a Steam game the profile folder is `<library>/steamapps/compatdata/<appid>/pfx/drive_c/users/steamuser`.

   ```sh
   tools/game/saves.sh record "<saves folder>" <scratch>/saves.before
   tools/game/saves.sh record "<install folder>" <scratch>/install.before
   tools/game/saves.sh record "<profile folder>" <scratch>/profile.before
   ```
3. **Launch against a throwaway profile.** The owner's saves are real progress: a new game in a roguelike replaces the run in progress, and a click into the world rewrites a save. So the game runs in a prefix of its own holding copies of the saves, unless the owner has named a test save for it, which its `tools/README.md` says.

   ```sh
   GBSP_SCREEN_TOKEN=<token> tools/game/launch.sh -c "AppData/LocalLow/<Studio>/<Game>" <appid> ~/.cache/gbsp-drive/<who>
   ```

   `-c` names a folder under the real profile folder to copy; repeat it for more, or leave it out for a fresh game. It prints the throwaway profile folder. The next launch with the same scratch folder reuses the prefix as it is.
4. **Stay out of the world where you can.** Menus pause a game; the world autosaves. Even in a copy, never press anything that spends, deletes or starts a new game, unless that is what you are testing.
5. **Check what the hub serves.** Run a hub on your brief's port with a config file pointing at the throwaway profile, `{"games": {"<id>": {"profile": "<throwaway profile folder>"}}}`, passed with `-config`. Compare each document with the game's own screen for the same save: counts first, then titles in order, then one text word for word.
6. **Close the game from a menu**: `tools/game/close.sh <appid>`. It stops only that app's processes, waits until the last is gone, and prints `closed app <appid>` (or `app <appid> is not running`). If it fails, keep the lock and run it again; if it fails again, stop and report to the owner, still holding the lock. Never kill the game by hand. Then stop any hub you started, by its port or command line: `pkill -f <pattern>` also matches the shell that runs it.
7. **Compare all three records.**

   ```sh
   tools/game/saves.sh compare "<saves folder>" <scratch>/saves.before
   tools/game/saves.sh compare "<install folder>" <scratch>/install.before
   tools/game/saves.sh compare "<profile folder>" <scratch>/profile.before
   ```
8. **Release the screen**, only after `close.sh` has reported the game closed: `GBSP_SCREEN_TOKEN=<token> tools/game/screen-lock.sh release`. It refuses while the game's window is open.
9. **Clean up with `tools/game/cleanup.sh <who>`**, which deletes `~/.cache/gbsp-drive/<who>`, prefixes and copies alike. Never delete them with `rm`. Run it also before a launch that needs fresh copies.
10. **Say what you did**: what was installed, which saves were copied or loaded, any prompt you answered, and the output of the three compares, with why each change is expected.

The check is the owner's: after a pass, move `Game.Checked` in a commit of its own and tell the owner you did.

## What `launch.sh` refuses, and why

It refuses whatever could let the game reach the owner's folders or Steam's sign-ins, and says why; its usage lists its options. The game sees the Steam libraries, the real prefix and the real install folder read-only, and only the scratch folder and a copy read-write. `-y`, which launches a game that counts activations, is the owner's decision.

Never run a launcher with your token to see whether it takes some arguments: if it does, the game starts. Without `GBSP_SCREEN_TOKEN` it reads them and stops at the lock.

It waits up to five minutes for a window and stops early if the game exits; its log is `<prefix>/launch.log`. A big game's first start in a new prefix may take minutes.

## Kinds of trap

- **A mod loaded through a DLL override does not load** under `launch.sh` unless `WINEDLLOVERRIDES` is set in its environment, which it allows only for a copy of the install (`-i`).
- **A mod the game loads itself from its install folder does load**, from files shared with the owner's game, while which mods are on is kept in the throwaway profile: remove it afterwards unless the owner wants it.
- **To reach something deep in a game**, such as an offer in a shop, a throwaway mod in your scratch folder can spawn it beside the player, turned on only in the throwaway profile; delete it from the install folder afterwards.
- **A game may rewrite its save as soon as it starts**, before any input, so that even its title screen is unsafe: run it from a copy.
- **A game may need to write into its install folder**, which `launch.sh` makes read-only: run it from a copy, and change a settings file there only in the copy.
- **A game's own launcher may start the real executable by a bare name**, which `close.sh` cannot tie to the install folder, so pass the game's own executable with `-e`.
- **A game, or Steam, may rewrite settings files on every start**: say which files changed and that the saves did not.
- **A process that runs out of memory takes the game and your whole run with it**, and other agents build on the same PC. While a game is open, run nothing else heavy: no build, no read of a game's data files. Before starting anything that may use more than about 2 GB, such as a general tool that loads a whole data file, run it under `systemd-run --user --scope -p MemoryMax=3G <command>`, so that it alone is stopped.

### Running from a copy of the install

For a game that saves under its install folder, such as an Unreal game's `<Project>/Saved`, or must write there:

```sh
mkdir -p ~/.cache/gbsp-drive/<who> && cp -a "<install folder>" ~/.cache/gbsp-drive/<who>/install && GBSP_SCREEN_TOKEN=<token> tools/game/launch.sh -i ~/.cache/gbsp-drive/<who>/install <appid> ~/.cache/gbsp-drive/<who>
```

The game writes only into the copy, which holds the saves as they were, and `close.sh` finds it there. A large copy takes real time and disk space, more across filesystems: check the free space first. Point the hub's `install` at the copy, and still record and compare the real install folder.

### A game Steam did not install

For a DRM-free copy, such as a GOG game through Heroic, pass `-g <install folder> -r <real prefix>`, the folder holding `pfx` and `config_info`; Heroic records it as `winePrefix` in its `GamesConfig/<product id>.json`, and nothing else there is read. Steam need not run, and `-c` copies from that prefix. Pass the game's Steam app id as APPID if it has one, so that `key.sh`, `shot.sh` and `close.sh` find it; add `-i <copy>` to run a copy.

## When a game will not start outside Steam

If a game exits or shows a DRM error under `launch.sh`, report it as a finding. Then launch it on the owner's real profile, `GBSP_SCREEN_TOKEN=<token> tools/game/steam-launch.sh <appid> [args]`, and stay in its menus: never enter a world, continue, load or start a new game. Record and compare as always.

## Driving and capturing

- Not every game's menus confirm with `return`.
- `shot.sh` captures what is on the screen, notifications included. Keep screenshots in your scratch folder.
- **A mod loader's console window can share the game's window class**, and `shot.sh` then captures the console: use the game's own scripts, which find its window by title.
- **Pointer**: most games take absolute positions: `games/big-walk/tools/click.sh X Y`. A game that draws its own cursor may follow only relative motion: `wlrctl pointer move DX DY`, then `wlrctl pointer click left`. To tell which, `click.sh` onto a menu item and take a screenshot: if the highlight did not follow, use relative motion.
- The scripts wait with `timeout N tail -f /dev/null`, which exits with 124: never chain it with `&&`.
- **A black window that never changes** may be a game waiting behind its own dialog, in a second window of the same class off the screen. List windows with `hyprctl clients -j`, bring the other into view with `hyprctl dispatch 'hl.dsp.focus({ window = "address:<address>" })'`, and look at the whole screen with `grim`.
