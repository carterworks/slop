# AGENTS.md

A KOReader plugin (`kweb.koplugin/`) that runs a small HTTP server inside KOReader
on a jailbroken Kindle: library browsing/upload/delete plus a settings UI that
writes through the same paths KOReader's own menus use. `dev/` is the local
harness and end-to-end checks. `legacy/` is the superseded standalone Go server —
reference only, do not extend it.

Read `README.md` and `dev/README.md` for background. This file is the working
agreement: environment facts, the loops, and the constraints that explain why the
code looks the way it does.

## Machines

Dev box (this checkout). `nix`, `curl`, `node` (v24), `ssh`/`scp`/`tar` are
available. `xvfb-run` and `unzip` are **not** installed system-wide — the harness
pulls them from nix.

Kindle — reachable right now, key auth already configured, no password:

```sh
ssh -p 2222 root@192.168.4.56
```

- dropbear is KOReader's own SSH plugin (port 2222), so it lives and dies with KOReader.
- KOReader `v2026.03` at `/mnt/us/koreader`, started from KUAL (`koreader.sh --kual`).
- Plugin installed at `/mnt/us/koreader/plugins/kweb.koplugin`, book root
  `/mnt/us/documents`, covers cached in `/mnt/us/.kweb/covers`, web UI on `:8080`.
- The IP is DHCP (`192.168.4.x`); `.56` is only the last known lease. If SSH/HTTP
  stop answering, confirm the address in KOReader — Network info (`/api/status`
  reports `ip` too).
- No `rsync` on the device (busybox userland). `unzip` is there, which
  `library.lua` needs.
- `crash.log` at `/mnt/us/koreader/crash.log` is the on-device log — `tail -f` it
  over SSH when something misbehaves (KOReader logs INFO/WARN there, including
  `kweb:` lines).

Local KOReader, same version as the device, comes from `flake.nix`: `nix develop`
unpacks a writable copy to `$KOREADER_DIR`
(`/tmp/ko/lib/koreader-2026.03` by default) and puts `xvfb-run`, `unzip`, `curl`
and `node` on `PATH`. Nothing needs to be installed by hand; `/tmp/kohome` is the
harness home.

This is a folder of the `slop` repo; work happens on `main` in this checkout. There is no
CI — the e2e scripts are the test suite.

## Loops

**1. Local, headless (fastest, no device).**

```sh
nix develop                       # shell: KOReader + xvfb-run/unzip/curl/node
./dev/run-local.sh                # start headless on :8080
./dev/run-local.sh stop           # stop

# or one-shot, without an interactive shell
nix develop -c ./dev/run-local.sh
KWEB_OPEN=/tmp/kohome/documents/Piranesi.epub nix develop -c ./dev/run-local.sh
```

The flake pins the exact release tarball (version + `hash` in `flake.nix`); bump
both together and re-run e2e when moving to a new KOReader, keeping the device
and harness on the same build. To relocate the KOReader copy, set `KOREADER_DIR`
in the environment before `nix develop` — the shellHook only materialises a
missing directory and never overwrites an existing one.

Symlinks this plugin from the checkout into that KOReader's `plugins/`, forces
`KWEB_DEV=1`, serves `http://127.0.0.1:8080`, logs to `/tmp/kohome/koreader.log`.
Overridable: `KWEB_PORT`, `KWEB_HOME`, `KWEB_LIBRARY`, `KOREADER_DIR`, `KWEB_OPEN`.
Open a book (`KWEB_OPEN=...`) whenever touching reading settings — `ConfigChange`
has nothing to act on in the file manager.

**2. On the device, without restarts.** A `dev` marker file in the plugin dir
makes `main.lua` re-require `api`/`settings`/`library` and re-read
`web/index.html` on every request, so front-end and API edits show up on a
browser reload. It is currently enabled on the device (and survives the deploy
command below). `rm .../kweb.koplugin/dev` turns it off.

**3. Checks.** `dev/e2e.sh` needs `node` (global `fetch`) and `curl`, both in the
`nix develop` shell. It mutates what it tests — uploads/deletes `e2e-test.txt`,
sets a number and a select then restores them, toggles night mode off again — so
it is safe but don't run it while the owner is reading with an eye on the screen.

```sh
nix develop -c ./dev/e2e.sh                 # local harness
nix run .#e2e                               # same, without entering the shell
BASE=http://192.168.4.56:8080 nix run .#e2e # the Kindle
```

Both should pass before and after a change. The settings-schema count check
(`>20 items`) is the canary for upstream KOReader refactors.

`dev/ui-e2e.mjs` is the deterministic frontend suite. It serves the real
`web/index.html` with a fixture API, drives fresh headless Chromium, and resets
the fixture for every test — no harness, device, or library state involved.

```sh
nix run .#ui-e2e                            # no harness needed
nix develop -c node dev/ui-e2e.mjs          # same, inside the shell
```

It covers the library and cover fallbacks, search and keyboard flow, the 3D
cover tilt and reduced-motion behavior, tabs and deep links, settings
filtering/order/save/failure, device actions, upload/rejection, delete/undo,
system theme, empty state, the mobile layout, and OS text scaling. Run it alongside the API e2e
before calling a front-end change done.

`dev/mem.sh` measures the always-on cost: RSS and Lua heap from `/api/status`,
plus per-request peaks, against a synthetic library on the production path (no
dev-reload). It restarts the local KOReader, so stop the harness first or let the
script do it.

```sh
nix develop -c ./dev/mem.sh                 # 300 books, :8080
BOOKS=100 UPLOAD_MB=16 nix develop -c ./dev/mem.sh
BASE=http://192.168.4.56:8080 ./dev/mem.sh  # a running Kindle (no peaks)
```

Run it before and after a change that touches the server, the API, the
library scan or the front-end polling. `rss_kb`/`lua_kb` in `/api/status`
are the values to quote; the web header shows the RSS too.

## Deploy

`scp -r` leaves stale files behind (an old `DEV.md` survived on the device for
exactly that reason), so replace the directory wholesale:

```sh
tar -C . -cf - kweb.koplugin \
  | ssh -p 2222 root@192.168.4.56 \
      'rm -rf /mnt/us/koreader/plugins/kweb.koplugin && tar -xf - -C /mnt/us/koreader/plugins && touch /mnt/us/koreader/plugins/kweb.koplugin/dev'
```

Then, only when `main.lua` or `server.lua` changed, restart KOReader remotely:

```sh
curl -X POST -d '{"action":"restart_koreader"}' http://192.168.4.56:8080/api/action
```

This returns `{"ok":true}` and then drops SSH and HTTP for ~6s: `UIManager:quit(85)`
and `koreader.sh`'s `while [ 85 ]` loop re-execs `reader.lua`. Reconnect and poll
`/api/status` until it answers. It is the only way to load changes to those two
files — no API can hot-reload them. Batch them with other edits, and prefer the
local harness for iterating on them so the device restart count stays low.

Do not `kill reader.lua` over SSH as a restart shortcut: that exit is not 85, so
`koreader.sh` exits and KOReader does not come back without someone tapping KUAL
on the device.

## Constraints (this is why the code looks odd)

- `server.lua` is HTTP/1.0, one connection at a time, driven via
  `UIManager:insertZMQ` so it never blocks the reader between requests. Request
  bodies are read synchronously, so an upload freezes the UI for its duration;
  `max_body` is 64 MB and the device has ~30 MB free RAM. Don't raise it. Bodies
  over 1 MB are exposed as `req.body_reader` and multipart parts are written to
  disk as they arrive, so an upload's peak RSS does not scale with the book size.
  Uploads land in the library root; that is why `forget(name)` matches
  `meta_cache`'s relative-path keys. If uploads gain subdirectories, pass the
  relative path.
- `/api/status` is polled every 20 s for the life of the process, so it must not
  scan the library: `Library:count()` caches the count and `local_ip()` caches the
  address for a minute. `server.lua` collects garbage after every request; without
  it LuaJIT lets the heap reach twice the live size and RSS ratchets by several MB
  under repeated polls and library loads.
- Plugins are rebuilt on every document load and reader/file-manager switch, so
  socket, settings and API state live in the `Shared` table in `main.lua`, not on
  the plugin object. `Shared.plugin` is refreshed in `init()` for that reason.
- Settings writes must go through `ConfigChange` / `Dispatcher:execute` (never
  poke `G_reader_settings` directly) so book sidecars and global defaults stay in
  sync with KOReader's menus. Reads come from the open document's sidecar first,
  then global defaults.
- Dispatcher's action list is a local in `dispatcher.lua`; `settings.lua`
  enumerates it through an upvalue of `Dispatcher.execute`. Upstream changes to
  that module can silently empty a whole group — the e2e schema check is the net.
- Kindle `INPUT` defaults to DROP, so `main.lua` adds/removes `iptables` rules
  around start/stop (`/usr/sbin/iptables`, not on the shell PATH). Anything that
  skips `stop()` leaves the port open.
- `library.lua` shells out to the device `unzip` for EPUB metadata and covers
  (KOReader exposes no Lua zip reader).
- `dev_mode()` re-reads modules and re-inits the library on every request. It
  must stay off in normal use; the marker file is deleted for shipping.
- Kindle-specific bits are guarded with `Device:isKindle()`; non-Kindle runs use
  `KWEB_LIBRARY`/`KWEB_CACHE`.

## Working notes

### Measuring

`dev/mem.sh` is the source of truth for RSS, not ad-hoc probes. It stops any
running reader, binds :8080, runs the shipping path against a synthetic library,
prints RSS, Lua heap, high-water and time per phase, and prints a JSON line for
diffing. Add a phase to `dev/mem.mjs` when you add an endpoint or a polling loop
instead of keeping a script in /tmp; the `status poll`, `book list` and `upload`
summaries are what regressions are judged on.

`BASE=http://<kindle>:8080 ./dev/mem.sh` measures a running device through
`rss_kb`/`lua_kb` from `/api/status`; no local process or PID is needed.

Rules that keep the numbers meaningful:

- Measure the production path. `dev/mem.sh` does; `dev/run-local.sh` is dev mode
  and inflates the heap by ~8 MB.
- Compare `d_rss` inside one run, not across restarts. Screen, last document,
  KOReader's caches and allocator state move the baseline by several MB.
- Keep the fixture fixed when comparing runs. 300 books and 64 kB covers are
  deliberate; changing the book count or EPUB size starts a new baseline.
- Don't touch books or status before the cold scan; a warm count moves the
  numbers. `VmHWM` is cumulative, so a later phase can inherit an earlier peak.

### Extending

- New API route: add a check to `dev/e2e.sh`. If it allocates on a listing or
  polling path, add a `dev/mem.mjs` phase too.
- New status field: add it to the `dev/ui-e2e.mjs` fixture when the UI reads it,
  and keep `/api/status` cheap — it runs every 20 s for the life of the process.
- New tooling: packages belong in `devShells.default.packages`; commands worth
  running on their own get an `apps` entry next to `e2e`/`ui-e2e`. No system
  installs and no documented-in-a-thread one-offs.

Tooling improvements we would take:

- `nix run .#mem` for parity with the other suites.
- A `--baseline <run.json>` mode in `dev/mem.mjs` so two JSON runs diff
  automatically instead of by eye.
- Wire `KWEB_PORT` into the plugin's listener setting; today it only moves the
  harness's readiness URL, so everything assumes 8080.

### Settled decisions (don't undo without a benchmark)

- `/api/status` uses `Library:count()` and never scans. The count may lag for
  books added outside the API until `/api/books` runs; the header count comes
  from the list, so that is deliberate.
- Bodies over 1 MB stream through `req.body_reader` and multipart parts are
  written to `.part` in the library. Never spool large bodies to `/tmp`; it is
  tmpfs on the Kindle.
- `server.lua` collects after every request. Removing it saves a few ms per
  request but cost ~12 MB of retained RSS in the 300-book benchmark.
- Memory is public API now: the web header and `dev/mem.sh` read
  `status.memory`. Keep `rss_kb`/`lua_kb` when refactoring status.

### Harness facts

- Run through the flake. `xvfb-run`, `unzip` and `node` are devShell packages,
  and `./dev/run-local.sh` outside `nix develop` fails on `xvfb-run`.
- The pinned LuaJIT has no `jit.*` modules, so `luajit -bl` is unavailable.
  Compile-check with `luajit -e "assert(loadfile('file'))"`; bare luajit cannot
  load KOReader modules, so execute plugin code through the harness.
- The plugin directory is a symlink: `find -L` and `grep -R` see through it.
  `main.lua`/`server.lua` need a restart; everything else hot-reloads in dev
  mode.

## Conventions

- Lua 5.1 / LuaJIT, KOReader plugin style (`WidgetContainer:extend`, `require`
  of frontend modules, `gettext` for user-facing strings).
- No new runtime dependencies: the device has LuaSocket and busybox `unzip`,
  nothing else. No build step — `web/index.html` is one self-contained file served
  verbatim, so keep HTML/CSS/JS inline.
- Keep API additions inside the existing shape: `api.lua` routes →
  `settings.lua`/`library.lua` logic → JSON.
- `Library` and `Settings` are plain tables, so methods and instance fields share
  one namespace. Prefix caches (`book_count`) so they cannot shadow a method, and
  invalidate a cache next to the mutation that changes its source (`forget`).
- Multipart uploads have two paths — `req.body` under 1 MB and `req.body_reader`
  above it. Tests cover both and at least two consecutive file parts.
- Comments explain why, matching the existing density: the file-level notes in
  `server.lua`/`settings.lua` exist for the non-obvious mechanics above.
- Small, atomic commits. Update `README.md` / `dev/README.md` when commands or
  user-visible behaviour change.
- `flake.nix` is the only build/tooling definition. Add tooling (a linter, a
  formatter) to `devShells.default.packages` rather than to a new entry point.

## Checklist for a change

1. `nix run .#ui-e2e` for frontend changes (no harness or device needed).
2. `nix develop -c ./dev/e2e.sh` locally (start the harness first).
3. `nix develop -c ./dev/mem.sh` for server/API/scan changes; compare the phase
   table with the run before the change.
4. Restart the local harness if `main.lua`/`server.lua` changed.
5. Deploy with the `tar` one-liner; restart via `/api/action` only if needed.
6. `BASE=http://192.168.4.56:8080 nix run .#e2e` against the device.
7. `tail /mnt/us/koreader/crash.log` for `kweb:` warnings before calling it done.
