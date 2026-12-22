# GBSP

Gaming Browser: Secondary Projection. A second screen for PC games: a game's live and last-known state, shown in a browser on your local network.

<p>
<img src="docs/screenshots/cyberpunk-2077.png" width="24%" alt="The Cyberpunk 2077 client on a phone">
<img src="docs/screenshots/deep-rock-galactic.png" width="24%" alt="The Deep Rock Galactic client on a phone">
<img src="docs/screenshots/noita.png" width="24%" alt="The Noita client on a phone">
<img src="docs/screenshots/control.png" width="24%" alt="The Control client on a phone">
</p>

<sub>The clients for Cyberpunk 2077, Deep Rock Galactic, Noita and Control, showing made-up data.</sub>

One program, the hub, runs on the gaming PC. It reads each game's state from disk and serves it read-only to your phone, tablet or laptop.

## Try it

With Nix:

```sh
nix run 'github:carterworks/slop?dir=gbsp'
```

Or from a clone, with Go, Node and pnpm:

```sh
pnpm install && pnpm -r --filter './games/*/client' build
go run ./cmd/gbsp
```

It prints the address to open and a QR code for a phone. Add `-demo` to see a made-up game with none installed. [docs/hub.md](docs/hub.md) covers settings, how games are found and running it as a service.

## What each game shows

Most of it needs nothing installed. Some games show live state with an adapter, which GBSP adds only when you ask: [docs/games.md](docs/games.md) says how for each game.

| Game | With nothing installed | With its adapter |
|---|---|---|
| Animal Well | The map you have seen, with your own stamps and pencil marks, as of the last telephone save | None exists |
| Big Walk | A map of the island with the puzzles and radio stations your last save has left | A live map with your position, the puzzles and the radio stations |
| Control | A checklist of collectibles: found, total and, if you ask, what is missing | None exists |
| Cyberpunk 2077 | The journal, V's build with perk trees, and a map of where you saved | Where V is on the map now, the tracked objective and how far it is |
| Deep Rock Galactic | Season challenges, class levels, the season and your stock | None yet |
| Noita | What you have discovered | The run in progress: wands, spells, perks, flasks and what is on offer |

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) has the rules and the steps for adding a game.

## Licence

GPL-3.0 ([LICENSE](LICENSE)), with [an additional permission](LICENSE-EXCEPTION) for combining with the games the adapters run inside. GBSP is not affiliated with any game's makers.
