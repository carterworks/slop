# Dev harness

Two loops, both faster than editing on the Kindle and restarting KOReader.

## 1. Same KOReader, on this machine

`flake.nix` pins KOReader 2026.03 — the exact Linux build the Kindle runs — and
on first use unpacks a writable copy to `$KOREADER_DIR`
(`/tmp/ko/lib/koreader-2026.03` by default; KOReader needs write access because
the harness symlinks the plugin into its `plugins/`). It also provides
`xvfb-run`, `unzip`, `curl` and `node`:

```sh
# one time, ever: nothing to install, the flake fetches KOReader
nix develop                      # shell with everything the harness needs

# every time
./dev/run-local.sh               # start (headless, on :8080)
./dev/run-local.sh stop
```

One-shot, without an interactive shell:

```sh
nix develop -c ./dev/run-local.sh
KWEB_OPEN=/tmp/kohome/documents/Piranesi.epub nix develop -c ./dev/run-local.sh
```

The plugin is symlinked from this checkout into that KOReader, `KWEB_DEV=1` makes
`main.lua` re-require `api`/`settings`/`library` on every request and re-read
`web/index.html`, so front-end and API changes show up with a browser reload —
no restart. Only `main.lua` and `server.lua` edits need a restart.

Open a book (`KWEB_OPEN=...`) when exercising reading settings: `ConfigChange`
has nothing to act on in the file manager.

## 2. End-to-end checks

```sh
nix develop -c ./dev/e2e.sh                 # local harness
nix run .#e2e                               # same thing, no shell
BASE=http://192.168.4.56:8080 nix run .#e2e # the Kindle
```

Covers the page, status, library listing, the settings schema, number and enum
round trips (set, read back, restore), rejected input, upload/delete, and path
traversal.

## 3. Frontend tests

```sh
nix run .#ui-e2e                           # deterministic, no device or harness
nix develop -c node dev/ui-e2e.mjs         # same, inside the dev shell
CHROME=/path/to/chrome node dev/ui-e2e.mjs # non-Nix override
```

This starts the real `web/index.html` against a small fixture API and drives a
fresh headless Chromium. It covers library rendering and cover fallbacks,
search and keyboard shortcuts, the 3D cover tilt and reduced-motion behavior,
tabs and deep links, settings ordering, filtering, save and failure paths,
uploads, delete/undo, system theme changes, the mobile layout, and OS text
scaling. The fixture is reset for every test, so runs are repeatable and never
touch the Kindle or the local KOReader library.

## 4. Memory

The plugin shares KOReader's process, so RSS is the number that decides whether
it can stay on. `/api/status` reports it from the process itself:

```json
"memory": { "rss_kb": 28740, "lua_kb": 7669 }
```

`rss_kb` is the whole process (KOReader plus the plugin), `lua_kb` is the Lua
heap. The library header shows the RSS as `RAM 29 MB` (hover for both numbers),
so a device that is already running can be watched without a laptop.

`dev/mem.sh` runs the production path (no dev-reload, which exaggerates churn)
against a synthetic library and measures what the browser actually does: the
first scan, the 20s status poll, repeated list loads, page loads, covers and an
upload. Local runs also sample `/proc` during a request for the peak.

```sh
nix develop -c ./dev/mem.sh              # 300 books, local harness
BOOKS=100 nix develop -c ./dev/mem.sh
UPLOAD_MB=16 nix develop -c ./dev/mem.sh
BASE=http://192.168.4.56:8080 ./dev/mem.sh   # a running Kindle (no peaks)
```

The synthetic library lives in `/tmp/kweb-mem` and is reused; the dev harness
library is never touched. Each phase prints RSS, Lua heap, process high-water
and time, then a per-request summary. Compare runs, not absolute numbers: the
KOReader build, screen size and library all move the baseline.

## 5. On the Kindle, without restarts

Drop an empty file at `/mnt/us/koreader/plugins/kweb.koplugin/dev` and KOReader
re-reads `api`/`settings`/`library` and `web/index.html` on every request:

```sh
ssh -p 2222 root@192.168.4.56 'touch /mnt/us/koreader/plugins/kweb.koplugin/dev'
tar -C . -cf - kweb.koplugin \
  | ssh -p 2222 root@192.168.4.56 \
      'rm -rf /mnt/us/koreader/plugins/kweb.koplugin && tar -xf - -C /mnt/us/koreader/plugins && touch /mnt/us/koreader/plugins/kweb.koplugin/dev'
```

`tar` rather than `scp -r`, which leaves deleted files behind. `AGENTS.md` covers
the rest of the device loop, including the remote restart for `main.lua` and
`server.lua` changes.

Verified on the device: editing `settings.lua` changes `/api/settings` on the
next request. It is currently enabled there; `rm .../kweb.koplugin/dev` turns it
off again. Changes to `main.lua` or `server.lua` still need one KOReader restart.
