---
name: windows-under-wine
description: Run GBSP's Windows tests, its Windows hub and registry lookups on a Linux machine, under Wine in a throwaway prefix. Use when changing anything that behaves differently on Windows (paths, the registry, launcher finders, file modes) and no Windows machine is at hand.
---

# Checking Windows behaviour under Wine

CI runs the Go tests and the published hub on real Windows. Before that, Wine catches most of it. Wine comes from Nix for one command at a time; do not add it to a dev shell.

**Always use a new prefix under your scratch folder.** Never use `~/.wine`, and never touch an existing Wine or Proton prefix: those are games' profile folders. Do not run the scripts in `tools/game/` in a shell where `WINEPREFIX` is exported: they tell a game's processes, and a scratch folder in use, by the Wine prefix in their environment.

```sh
export WINEPREFIX=<scratch>/prefix WINEDEBUG=-all DISPLAY= WAYLAND_DISPLAY=
wine() { nix shell nixpkgs#wineWow64Packages.minimal -c wine "$@"; }
```

- **Tests of one package**: `nix develop -c sh -c 'GOOS=windows CGO_ENABLED=0 go test -c -o <scratch>/core.test.exe ./core'`, then `wine <scratch>/core.test.exe`. Tests that run `go build`, which is most of `cmd/gbsp`, cannot run this way; CI covers them. One core test fails under Wine and is not a failure of the code: `TestRemoveDeletesALinkAndNotWhatItPointsAt` ("our folder holds a link"), since Wine follows the link when it removes the folder holding it.
- **The built hub**: `nix build .#windows -o <scratch>/hub`, then `.github/check-hub.sh wine <scratch>/hub/bin/gbsp.exe` inside the `nix shell` above. It places an adapter into a made-up folder and reads every client.
- **A registry lookup**: `wine reg add 'HKLM\SOFTWARE\WOW6432Node\...' /v path /d 'C:\...' /f`, lay out made-up folders under the prefix's `drive_c`, run the hub or a small program, then `wine reg delete` the key. A test that writes the registry would change a real Windows machine's, so this stays a check by hand; say in your report that you ran it.
- **`go vet` for Windows needs no Wine**: `GOOS=windows CGO_ENABLED=0 go vet ./...`.

Under Wine a Linux path is on drive `Z:`. What Wine cannot show: real file permissions, the late folder times in an NTFS listing, the refusal to delete a folder in use, a real launcher's records, and anything about a game.

## A launcher's real records

When this machine has a launcher installed, check a finder against its real records as well as against made-up ones. Read only the files the finder reads.
