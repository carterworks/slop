# Running the hub

A release holds the hub as one file for Linux, `gbsp-linux-amd64`, and one for Windows, `gbsp-windows-amd64.exe`, with every client and adapter inside; nothing else needs installing. CI builds both from this repo and lists their checksums in `SHA256SUMS`. To check a download, build the same tag yourself with `nix build .#default` or `nix build .#windows` and compare the files.

From a clone, build the clients first, or each game's page says its client is not built:

```sh
nix develop -c sh -c "pnpm install && pnpm -r --filter './games/*/client' build && go run ./cmd/gbsp"
```

It prints the addresses to open, e.g. `http://192.168.1.20:8787/`, and a QR code of the home-network one for a phone to scan. The home page lists the games found on this machine, each with who owns it, when it was last checked against the real game, what it shows with nothing installed and with its adapter, and whether that adapter is installed (with the command that installs it if not); after them, in a list of their own, come the games not found. Flags:

- `-port 9000` listens on another port.
- `-config path` reads another config file.
- `-demo` also serves the demo game, which plays into a temporary folder it removes when you stop the hub, at `/demo/`. `-demo-speed 10` runs its clock ten times faster.
- `-client big-walk=games/big-walk/client/dist` serves that game's client from a folder instead of the copy built into the binary, for working on a client without rebuilding.

`gbsp -h` lists them all.

The config file is optional and lives at `~/.config/gbsp/config.json` on Linux (`%AppData%\gbsp\config.json` on Windows):

```json
{
  "port": 8787,
  "games": {
    "big-walk": { "install": "/mnt/games/SteamLibrary/steamapps/common/Big Walk" },
    "noita": { "tier": "saves" }
  },
  "outside": [
    { "id": "hello", "name": "Hello", "address": "127.0.0.1:9100" }
  ]
}
```

`"tier": "saves"` keeps that game to what it writes anyway: see [What each game shows](../README.md#what-each-game-shows). Folders are whole paths. Settings for a game this hub does not have are ignored.

`outside` lists game plugins that run as programs of their own (see [CONTRIBUTING.md](../CONTRIBUTING.md#outside-this-repo)).

An `install` or `profile` set under `games` in the config always wins, even if it does not exist (the log says so once). Besides that, GBSP reads the records of the launchers it knows, Steam first, then GOG:

- Steam's library folders give the install folder and, under Proton, the profile folder inside the prefix. On Linux, GBSP looks for Steam in `~/.local/share/Steam` or `~/.steam/steam`; on Windows, where the registry says it is installed, then in `%ProgramFiles(x86)%\Steam`.
- A GOG game installed through Heroic on Linux is found through Heroic's list of installed GOG games, in `~/.config/heroic` or, for the Flatpak, `~/.var/app/com.heroicgameslauncher.hgl/config/heroic`, which also gives the profile folder inside the game's Wine or Proton prefix. GBSP reads only that list and the game's own settings file there, never the files holding your sign-in. On Windows, a GOG game is found where GOG's installer or GOG Galaxy recorded it in the registry.

However a launcher found the game:

- A game not found is looked for again every ten seconds, in the background, so a game installed, or a drive mounted, after the hub starts is picked up without a restart.
- A found game that disappears (uninstalled or moved to another library) is forgotten and looked for again.
- Once a launcher has found the game, its records are not read again while the install folder is there. A profile folder made later, as Proton makes one on the game's first launch, is still picked up once it appears.
- What a launcher knows belongs to the copy it found. If the config sets `install` to a different folder, nothing of the launcher's is used, the profile folder included.

A game on no launcher GBSP can read needs its folders set in the config:

- On Windows, set `install`. The profile folder is your own unless the config sets one.
- On Linux under Wine (Lutris, Bottles, a game Heroic did not install from GOG), set `install` and `profile`. The profile folder is the user's folder inside the Wine prefix, `<prefix>/drive_c/users/<name>`.

## Keep a game to its saves

If you do not want a mod in a game, set `"tier": "saves"` for it under `games` in the config. The hub then serves only what that game writes anyway, even if its adapter's files are still in the game's folders, and `gbsp adapter install` refuses that game until you take the line out; `gbsp adapter remove <id>` still works.

## Install as a service

The flake builds the hub with every client and adapter embedded. To try it:

```sh
nix run 'github:carterworks/slop?dir=gbsp' -- -port 8787
nix build .#default
```

Add the flake as an input, then enable the service in either module. It runs as a systemd user service (as you, so it can read your Steam library and write `~/.cache/gbsp`) and starts with your session.

```nix
inputs.gbsp.url = "github:carterworks/slop?dir=gbsp";
```

Home Manager (`imports = [ gbsp.homeManagerModules.default ];`):

```nix
services.gbsp.enable = true;
services.gbsp.port = 8787;
```

NixOS (`imports = [ gbsp.nixosModules.default ];`):

```nix
services.gbsp.enable = true;
services.gbsp.port = 8787;
```

A phone on the LAN needs the port opened, which neither module does: `networking.firewall.allowedTCPPorts = [ 8787 ];`.
