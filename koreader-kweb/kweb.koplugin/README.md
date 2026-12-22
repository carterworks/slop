# kweb — a web UI for KOReader

A KOReader plugin that runs a small HTTP server inside the reader: upload books
from a browser and edit KOReader's settings without touching the device.

Runs only while KOReader runs. Stops on suspend/standby, comes back on resume.

## Install

```sh
scp -r kweb.koplugin root@<kindle>:2222:/mnt/us/koreader/plugins/
```

Restart KOReader once so the plugin loads. It then serves `http://<kindle-ip>:8080`.

Menu → **More tools → Web UI** to start/stop, change the port, show the URL as a
QR code to scan from a phone, or disable autostart.

## Settings

The settings tab lists every option KOReader's own menus expose, in two groups
that map onto its two settings engines:

- **Text layout** — `ui/data/creoptions.lua` (EPUB/text): font size, line
  spacing, margins, contrast, hinting, kerning, status bar, columns, CSS/embedded
  fonts, render mode…
- **PDF / page** — `ui/data/koptoptions.lua` (PDFs): zoom, crop, reflow, contrast,
  margin, rotation, OCR…
- **Device / Screen / General / Other** — every action registered with
  `frontend/dispatcher.lua`, including ones plugins add (turn pages, progress
  sync, file-manager sorting, night mode…).

Writes go through the same paths KOReader's own UI uses: a `ConfigChange` event
for reading options, `Dispatcher:execute` for actions. Values are read from the
open document's sidecar, then the global defaults, so what you see is what the
current book is using. Changes apply to the open book immediately and are also
saved as the default for the next one.

Search filters on label, key and group; `/` focuses it, `?q=` deep-links it.

## Library

- Scans the books folder, reads title/author/series from EPUB OPF metadata,
  extracts and caches covers (`/mnt/us/.kweb/covers`), deletes books.
- Uploads are multipart, written atomically (`.part` then rename).

## How it works

- `server.lua` — HTTP/1.0 over LuaSocket, plugged into KOReader's event loop with
  `UIManager:insertZMQ`, so it never blocks the reader between requests. A request
  body is read synchronously, so a large upload briefly freezes the UI.
- `main.lua` — plugin lifecycle, menu, port, firewall. The Kindle's INPUT chain
  defaults to DROP, so the port is opened with `iptables` (as KOReader's SSH
  plugin does) and closed again on stop.
- `api.lua` — routes, JSON, multipart parsing.
- `settings.lua` — schema from `CreOptions`/`KoptOptions` plus Dispatcher's
  action registry, and the apply paths for both.
- `library.lua` — library scan, EPUB metadata and covers (via the device's
  `unzip`, since KOReader exposes no Lua zip reader).

## Development

See `dev/README.md` — a local KOReader of the same version runs headless for
iteration, `dev/e2e.sh` asserts against local or device, and a `dev` file in the
plugin dir turns on hot reload on the Kindle.

## Uninstall

Delete `/mnt/us/koreader/plugins/kweb.koplugin`, then
`iptables -D INPUT -p tcp --dport 8080 -m conntrack --ctstate NEW,ESTABLISHED -j ACCEPT`
if the rule stuck around.
