# Contributing to GBSP

Read [GLOSSARY.md](GLOSSARY.md) first and use its words exactly, in code, comments, commits and docs. Each term has a list of words to avoid. If you need a new term, add it to the glossary in the same commit.

The demo game in `games/demo/` is the reference game plugin: it has every kind of source and needs no game installed. Read it before writing your own, and copy its shape when in doubt.

## Rules

These hold everywhere. The linked decision record says why.

1. **The hub only reads a game.** Its routes are all `GET`. Nothing a browser sends changes the game, its folders or the PC, because the hub has no sign-in and anyone on the LAN can reach it. A game plugin has no routes of its own: it declares what there is to serve, and core serves it ([ADR 0006](docs/adr/0006-a-game-plugin-gives-core-data-not-routes.md)).
2. **The hub is Go, standard library only.** `go.mod` has no requirements; do not add one. If a game needs someone else's code, port it into the game plugin and keep its licence beside it, as `games/cyberpunk-2077/kraken` does.
3. **`core` knows nothing about any game.** Code moves into `core` only once a second game needs what the first one does. Until then it lives in the game plugin.
4. **A game plugin owns the names of the documents served under `/<id>/`, and nothing else** ([ADR 0001](docs/adr/0001-game-plugins-are-compiled-into-the-hub.md), [ADR 0006](docs/adr/0006-a-game-plugin-gives-core-data-not-routes.md)).
5. **Never commit data taken from a game's files**: no names, maps, icons, saves or decoded tables ([ADR 0003](docs/adr/0003-game-data-is-never-committed.md)). Read it from the player's install when the hub runs, and make up the data your tests use.
6. **Read what the game already writes before adding an adapter** ([ADR 0004](docs/adr/0004-zero-install-before-adapters.md)). The order is: saves and other files the game writes, then a settings file, then a script the game's mod loader runs as text, then a compiled mod. A game plugin aims at both tiers, the saves tier with nothing installed and the live tier from an adapter, and keeps notes on the one it cannot reach ([ADR 0009](docs/adr/0009-a-game-is-supported-in-tiers.md)).
7. **An adapter writes state files; it never opens a socket** ([ADR 0002](docs/adr/0002-adapters-write-files.md)).
8. **GBSP places adapter files only when the player asks from the gaming PC**, never while serving a request ([ADR 0005](docs/adr/0005-gbsp-installs-adapter-files-on-request.md)). It does not download anything and does not install other people's mods.
9. **Code and tests treat a real game's folders as read-only.** A test builds its own made-up folders in a temporary directory.
10. **No part of GBSP may require a particular launcher.** Launcher-specific code only helps find a game or check a need ([ADR 0007](docs/adr/0007-no-launcher-is-required.md)).

## Layout

```
cmd/gbsp/            the hub's entry point and its end-to-end tests
core/                the game-agnostic part of the hub
games/<id>/          one game plugin
  <name>.go            the declaration: exports Game
  other .go files      the reader, if the game's files need parsing
  client/              the client, a Node project in the pnpm workspace
  adapter/             the adapter's source, if the game has one
  NOTES.md             each tier: what it serves, or what was tried and why it did not work
  tools/               scripts for working on this game
clients/frame/       the frame every client is built from
pnpm-workspace.yaml  the clients' pnpm workspace, with its one pnpm-lock.yaml beside it
examples/outside-plugin/   a game plugin that runs as its own program
examples/kilnmark/         a made-up game to build a game plugin against, when testing the docs
tools/               scripts for working on any game plugin
  game/                start, drive, capture and close a Steam game, the screen lock and the saves check
docs/adr/            decision records
docs/games.md        what a player does for each game
docs/hub.md          running and configuring the hub
docs/screenshots/    the README's pictures, taken by the smoke tests (`SMOKE_SHOTS`) from made-up data, never from a real game (rule 5)
.agents/skills/      procedures for coding agents, one folder each
nix/                 the service modules
check                the gate, which runs every check of the repo's rules ("Tests")
.githooks/           the git hooks that run it
```

## Adding a game plugin

A game plugin is either a Go package in this repo, built into the hub, or a program of its own outside it.

### In this repo

1. Pick the id: lowercase letters, digits and hyphens, such as `big-walk`. It is the folder name, the URL prefix and the config key.
2. Create `games/<id>/` with a Go package that exports a `core.Game` named `Game`, copying the demo's shape. Set `StateFiles` if an adapter writes JSON files to serve as written, and `NewReader` for what the game writes anyway (see [The hub side](#the-hub-side)); the fields are documented on `core.Game`. Set `Launchers` for each launcher GBSP can read that the game is on; a game with none is found through the config. Start the package's doc comment by saying what the game plugin's sources are.
3. Add `Game` to the `games` list in `cmd/gbsp/main.go`.
4. Write the client in `games/<id>/client/` (see [Clients](#clients)).
5. If the game needs an adapter, write it in `games/<id>/adapter/` and declare it (see [Adapters](#adapters)).
6. In `flake.nix`, add a `cp -r ${clients}/<id>/. games/<id>/client/dist/` line in `preBuild`; `clients` builds every client in the workspace. If the client's dependencies changed `pnpm-lock.yaml`, update the one `hash` in `clients`: put `pkgs.lib.fakeHash` there, run `nix build`, and copy the hash from the error. Nix does not fetch again a fixed-output download it already holds, so a build that passes does not prove the hash: check it with `nix-store --realise --check` on the `gbsp-clients-pnpm-deps` derivation. A compiled adapter gets a package of its own, with its downloads pinned in a file in the repo, and a `cp` line in `preBuild`; copy `bigWalkAdapter`.
7. Write tests that run without the game (see [Tests](#tests)).
8. Add the game to the README's table, and a section to [docs/games.md](docs/games.md) telling a player what, if anything, they must do for it.

### Outside this repo

Run your program yourself, listening on a local port, and list it under `outside` in the config file; the hub links it from the home page and forwards each `GET` and `HEAD` under `/<id>/` to it with the prefix stripped; any other method is answered by the hub, as for every game (rule 1). [examples/outside-plugin](examples/outside-plugin) is a working example in one Node script, and its README says what the hub does with requests and replies. A game plugin that needs routes of its own, or anything else a `core.Game` cannot declare, is written this way.

## Tiers

A game plugin offers up to two tiers and keeps notes on the rest ([ADR 0009](docs/adr/0009-a-game-is-supported-in-tiers.md)).

The live tier is what makes a second screen worth keeping beside the game; the saves tier is what a player who will not put a mod in their game still gets. `games/<id>/NOTES.md` has a heading for each tier saying what it serves, or what was tried, why it did not work and what someone might try next; a test checks the heading for each tier it does not serve. A games folder may hold nothing but its notes.

`Game.Tiers` gives, for each tier the game plugin serves, one short sentence saying what it shows; the hub's home page and `gbsp adapter` show them to the player. A game with a live tier declares an adapter, and one with an adapter declares a live tier; the README's table "What each game shows" says the same and is kept in step by hand.

A player can keep a game to the saves tier with `"tier": "saves"` under `games.<id>` in the config. Core then serves each state file's `Default`, with no `Last-Modified`, and no state file tiles, whatever the adapter left in the game's folders; a reader's documents are served as before. Every reply under `/<id>/` carries `GBSP-Tier: saves`: the frame then hides its offer of the adapter, and the client says the player's choice (`doc.savesOnly`) where it would have said what the adapter adds.

Each tier that is served must help someone while they play, on its own terms: a saves tier may be less and older, not useless. The client works on the saves tier alone, says how old what it shows is, and says what the live tier would add and how to get it.

## The hub side

A game plugin gives core a declaration, and core serves it under `/<id>/`: the client at `GET /`, each document at `GET /<name>`, and tiles at `GET /tiles/{version}/{z}/{x}/{y}`. Only `GET` and `HEAD` are answered. A document's name is lowercase letters, digits and hyphens; `events` and `tiles` are core's.

- **State files are served as written.** They are what an adapter writes, so they are the live tier, and a game that declares them declares an adapter; what the game writes anyway is read by a reader, even when it is JSON, and is the saves tier. `StateFiles` names a folder under the install folder, or under the profile folder with `InProfile`, and the JSON files in it, each with the name it is served under and a `Default` body, which must be JSON, served until the file first exists. Core takes a file only when it parses, serves the last good copy until the next one, sends the file's age as `Last-Modified`, and announces each change on `events` (`data: <name>`). Do not build this again.
- **A reader is for files that need parsing.** `NewReader` returns a `core.Reader` whose `Documents` map each name to a `Read`, and core sends what a `Read` returns as JSON. Reader documents are not announced on `events`: the client asks again.
- **`NewReader` returns at once.** Core calls it before it starts serving. Slow work, such as reading a game's archives, happens in the first `Read` that needs it.
- **A `Read` gets the game's folders as they are now**, on every call, with the request's query. A game can be installed after the hub starts, so an empty folder means "not found yet": answer `core.Unavailable` with a short message for the player, such as "the game's profile folder was not found".
- **Three errors choose the reply**, wrapped or not:
  - `core.NotFound(message)` is a 404 with `{"error": message}`, for what does not exist, such as an unknown save.
  - `core.Unavailable(message)` is a 503 with `{"error": message}`, for what a retry may fix: a folder not found yet, a file being written.
  - `core.Building(progress)` is a 202 with `{"building": true, "progress": progress}`, while the document is being made; progress runs from 0 to 1.

  Any other error, and any panic, is logged with the game's id and answered with a 500 that says only that the game plugin failed. A message meant for the player must use one of the three.
- **A message never holds a local path or raw error text**, which can name one. Log the error with the game's id and send a sentence of your own.
- **A `Read` and `Tiles` run for many requests at once.** Guard whatever a reader keeps between calls, such as a cache, with a lock.
- **A reader never writes outside its cache folder.**
- **Derive a game's values from its data; do not write them into the code.** A list of ids, a name the game uses for a kind of thing or a number from its tables changes with updates and mods. Read it when the hub runs, or find the rule in the shape of the data that gives the same answer, as `games/cyberpunk-2077/perks` tells small perks from large by what they hang off. Check such a rule against all of the real data first, and refuse what does not fit it.
- **Expect half-written files.** Take a file only when it parses. Keep serving the last good copy until the next one, or answer `core.Unavailable` if there is none.
- **Cache what is slow to read from the game** in `core.CacheDir(id)`, with `core.WriteCache` and `core.ReadCache`. Key the cache with `core.Fingerprint` over the files it was built from and `core.ShapeOf` the cached types, so a game update, a new mod or a change to those types makes it stale.
- **The age of a file is the only sign a game has stopped.** Core sends a state file's as `Last-Modified`; a reader puts the time of what it read in the document. Pass it on to the client rather than guessing whether the game is running.
- **Tiles are a pyramid** laid out `{z}/{x}/{y}.avif` or `{z}/{x}/{y}.png`, which core serves AVIF first and lets the browser cache forever. A game has one of two kinds:
  - With state files, `StateFiles.Tiles` names the pyramid's folder under `Dir`. Core ignores the version: the adapter puts one in its state, and the client asks with it, so a new map gets new URLs.
  - With a reader, `Reader.Tiles` returns the folder of the version asked for, or `""` when there is no such version. The version comes from a browser. Core passes on only letters, digits, `.`, `_` and `-`, and never `.` or `..`; still, return only a folder the reader made itself.

## Clients

- A client is its own Node project, with its own `package.json` and scripts, in the one pnpm workspace that `pnpm-workspace.yaml` at the root lists.
- **A client is built from the frame in `clients/frame`** ([ADR 0011](docs/adr/0011-clients-share-a-frame-and-its-words.md), [ADR 0012](docs/adr/0012-the-frame-is-preact-components.md)): a Preact application that renders the frame's `Frame` with the game's name, documents, saves, views and look. [clients/frame/README.md](clients/frame/README.md) says how, and the demo's client, `games/demo/client`, is the example to copy. A view takes its name from the glossary's "Views" section, whatever the game calls it, and a word is added there when none fits. Clients share code only through `clients/`, never with each other.
- `pnpm install` once, at the root, installs every client from the one `pnpm-lock.yaml` there; run inside a client folder, it does the same. A client has no lockfile of its own. `pnpm add -D <package>` in a client folder adds to that client and the root lockfile.
- `pnpm -r --workspace-concurrency=1 smoke` at the root runs every client's smoke test, one at a time. Each listens on a port the system picks, so checks in two checkouts can run at once; a smoke test never names a port.
- `pnpm build` writes `client/dist/`. The hub embeds it with `//go:embed all:client/dist` and `core.BuiltClient`, which serves a "client not built" page on a fresh clone. For that to compile, commit `client/dist/.gitignore` containing `*` and `!.gitignore`, and nothing else from `dist`.
- **Use relative URLs only**: `fetch("state")`, never `fetch("/state")`. The page is served under `/<id>/`. With Vite, set `base: "./"`.
- `pnpm dev` runs a dev server that proxies the game's documents and tiles to a hub on port 8787.
- A client takes its build settings from the frame (`@gbsp/frame/vite`, `@gbsp/frame/tsconfig`). React itself is never installed, so an import of it that slips past the aliases to Preact fails the build.
- `pnpm smoke` checks the client in a headless browser with no game installed, with the frame's harness: `checkFrame` gives every client the frame's checks, and the client adds its own.

## Adapters

- The source lives in `games/<id>/adapter/` and builds on its own. The hub build never needs an adapter's toolchain.
- **Write each state file to a temporary file and rename it into place**, so the hub never reads half of one. `games/big-walk/adapter/Output.cs` is the pattern.
- Write live state about once a second. Write things that rarely change, such as map tiles, once and reuse them.
- Write into a folder under the game's install folder or profile folder, since those are the two folders the hub can find.
- If someone else must read your state files, describe them the way [`games/demo/FILES.md`](games/demo/FILES.md) does.
- The build never writes into the game's folder. Placing files there is GBSP's job, and only when the player asks.
- **GBSP ships only what CI can build from text in the repo** ([ADR 0008](docs/adr/0008-gbsp-ships-only-what-ci-can-build.md)). Never commit a built adapter. An adapter that compiles against the game's code compiles against declarations instead, so the build needs no game: [`games/big-walk/adapter/README.md`](games/big-walk/adapter/README.md) shows how, and how the owner checks them against the real game. Keep debug information and the commit out of the output, so that two builds of the same source give the same file.
- An adapter that cannot be built without the game is not shipped. It stays with its author, and the game plugin lists it as a need with a link.

### An adapter from another repo

- **One of GBSP's own, developed in a repo of its own**, is a flake input pinned by hash and built by CI from that source, like one in this repo; the hub carries it and places it on request ([ADR 0010](docs/adr/0010-an-adapter-may-come-from-another-repo.md)). Its hash moves in a commit of its own.
- **A game with no mod loader** may still get a live tier through a generic loader someone else ships, when there is no other way: the loader is a need the player installs, and the adapter is a plugin for it under a `gbsp`-named folder. GBSP never places a file under a system library's name itself, since that name cannot say whose the file is.
- **Someone else's mod** is never carried, downloaded or placed. The game plugin reads the files that mod writes and lists the mod as a need with a link and a check that only reads. Name the versions of the mod it was checked against, refuse files it does not understand, and say in `NOTES.md` where the mod's layout is described.

### Declaring an adapter

A game plugin declares its adapter in `Game.Adapter` (see `core/adapter.go`), and `gbsp adapter` reports on, installs and removes it. `games/demo/install.go` is the small example; `games/big-walk/adapter.go` carries a prebuilt file.

- **Every adapter file's path has an element starting with `gbsp`**, such as `BepInEx/plugins/gbsp-big-walk.dll` or `mods/gbsp/settings.json`. GBSP keeps no record of what it installed: the name is the only thing that makes a file GBSP's. The first such element, and everything under it, is GBSP's to create, replace and delete. The folder that holds it must already be in the game, because GBSP creates no folder that is not its own; when it is missing, the install fails and places nothing. The hub refuses to start with a path that has no such element.
- **`Content` supplies the file's bytes**, generated in Go or carried in the binary. For a file that has to be built first, the build writes into `games/<id>/adapter/dist/`, which holds a tracked `.gitignore` containing `*` and `!.gitignore` so nothing built is committed. Embed it with `//go:embed all:adapter/dist`, and return an error wrapping `core.ErrNotBuilt` when the file is not there.
- **Anything GBSP cannot do by placing a file is a `Need`**: a mod loader, a launch option, an old file to delete. Give it a name the player understands, a check that only reads and answers not checked when it cannot tell, rather than guessing, and one sentence of help saying what to do. Never do the step for the player, and never edit or delete a file that is not GBSP's by name.
- Test the declaration against made-up game folders: each need met and not met, and an install that places the file.

## Dev shells

`nix develop` gives what the hub, the clients, their tests and the gate need: Go, Node, pnpm, a browser, a QR decoder, staticcheck, oxlint and shellcheck. It also turns on the repo's git hooks. Do not add a game's tools to it.

A game that needs more gets a shell named after its id, built from the default one plus its own tools, as `nix develop .#big-walk` adds the .NET SDK. `nix develop .#drive` is the default shell plus the driving tools, for the scripts in `tools/game/` with any game. Nix fetches a shell only when someone enters it, so a hundred of these cost nothing to people who do not use them.

## Tests

- **`./check` at the top of this folder is the gate**: every check of the repo's rules that a machine can run. A failure ends with the rule broken and where it is stated. It enters `nix develop` by itself when its tools are missing.
  - `./check` is the fast stage, a few seconds: gofmt, `go vet` and staticcheck for Linux and for Windows, shellcheck over every script, oxlint with the rules of hooks over the clients, the frame and the scripts (`.oxlintrc.json`), and the tests in `cmd/gbsp/source_test.go` and `cmd/gbsp/prose_test.go`, which read the repo's files rather than run the hub.
  - `./check full` adds, in minutes: the Go tests in the Nix sandbox, where nothing outside a temporary folder can be written (rule 9), with the race detector on `cmd/gbsp`, `core` and each game's own package; both hubs, by `nix flake check`; every client's smoke test; the built hub, run by `.github/check-hub.sh`; and the message of each commit since the commit-msg hook. Run it before you call work done. Nix sees only the files git knows: `git add` a new file first.
  - The pre-commit hook runs the fast stage on what is staged, in a copy, so that another agent's unstaged work in the same checkout neither fails nor passes your commit. The commit-msg hook holds the rule for messages in [Writing](#writing). Entering any dev shell turns both on, with `git config core.hooksPath .githooks`, for every worktree of the checkout at once. Never commit with `--no-verify`: fix what the gate says or, for a false alarm, the check. A refused commit leaves what you staged staged, so the next `git commit` takes it too: look at `git diff --cached --stat` first. Silence one of staticcheck's with `//lint:ignore <check> <why>` on the line before.
  - A new check that reads only the repo's files goes in `cmd/gbsp/source_test.go`, so that every commit runs it; its message names the rule and where it is stated.
- `go test ./...` passes on a machine with no game installed and without Nix.
- Prefer a test that starts the real handler or the real hub and reads it over HTTP, with real files in `t.TempDir()`. Avoid mocks, and skip unit tests that only restate the code.
- A game plugin's tests serve it through `Game.Handler` with made-up folders, as the demo's do. A `core.Hub` finds a game's folders in the background, even those set in `Folders`, and serves defaults until then, so a test that serves one waits for that lookup to end before it reads.
- A test that needs a real game is skipped unless an environment variable points at it, such as `GBSP_CYBERPUNK_DIR`. Name yours `GBSP_<GAME>_<WHAT>`.
- On a PC with games installed, `GBSP_GAME_DATA=$PWD go test ./cmd/gbsp -run TestListServedGameDataThatIsCommitted -v -timeout 1h` lists each string the hub serves from them that a tracked file or a commit message on the branch also holds, and says which games it skipped as not installed. Run it before merging a change to a game plugin and read each line against rule 5: it lists rather than fails, since an identifier a reader needs and a game's plain word are found as well.
- `cmd/gbsp/e2e_test.go` builds the hub and runs it against the demo game. Put a test there when it is about the hub as a whole.
- Write the failing test first, see it fail, then make it pass.
- CI (`.github/workflows/gbsp.yml` at the top of the slop repo) runs `./check full` on Linux, so that passing here is passing there, then the Go tests and the built Windows hub on Windows, which the gate cannot. A tag starting with `gbsp-v` publishes those same two hubs as a release.

## Owning a game

Each game plugin has one owner, named in `Game.Owner`: the person who has the game and can run it. After a game update that matters, or after changing the game plugin or its adapter, the owner checks it in the real game and updates `Game.Checked` in a commit of its own; the hub's home page and `gbsp adapter` show that date and build to a player who has the game. A pull request that changes a game plugin's behaviour needs its owner's check before the date moves.

## Writing

- **Comments say why, not what.** Most code needs none. If a comment restates the next line, delete it.
- **Prose says what the code cannot.** Write what a thing is for, the rule, the reason, and how to do a task. Leave out what a reader would see by opening the code, what is true only today, such as a count of games or a time measured once, and the story of how the code got here. A diagram or description of the code as it stands is not committed: it is out of date at the next change.
- **Commits are small and do one thing.** The message is a conventional commit type with the scope `gbsp`, then one short sentence starting with a verb, at most 100 characters in all, with no full stop and no body, so no attribution or co-author line either: `fix(gbsp): serve Big Walk's client through the core's choice`. Rewrite one git writes for you, such as a revert's, to fit. Each commit builds and passes the tests on its own: when one change depends on another, commit the other first, and set a file aside with `git stash push -- <path>` to test the rest without it.
- **Write a decision record** in `docs/adr/` when a choice is hard to undo, would surprise a newcomer and had a real alternative. Keep it to a paragraph or two and a "Consequences" section; number it after the last one.
- **Look at `git diff --cached --stat` before each commit.** A file removed earlier with `git rm` is already staged and goes into the next commit, whatever paths that commit adds.
