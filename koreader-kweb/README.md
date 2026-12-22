# koreader-kweb

A KOReader plugin that runs a small web UI inside the reader, so a jailbroken
Kindle can take books and settings changes from a browser instead of `scp`.

![Library](docs/library.png)

Three tabs worth knowing about:

- **Library** — books on the device with covers pulled out of EPUB metadata,
  search, a subtle 3D tilt on the covers, and delete with a six-second undo.
- **Add books** — drag-and-drop upload with per-file progress for EPUBs, PDFs,
  MOBI/AZW3, KFX, comics, FB2 and plain text.
- **Settings** — every option KOReader's own menus expose (66 on a Paperwhite,
  from font size to PDF crop), searchable, applied live to the open book.

![Settings](docs/settings.png)
![Search](docs/settings-search.png)

## Install

```sh
scp -r kweb.koplugin root@<kindle>:2222:/mnt/us/koreader/plugins/
```

Restart KOReader once so the plugin loads; it then serves `http://<kindle-ip>:8080`.
Menu → **More tools → Web UI** to start/stop, change the port, show the URL as a
QR code to scan from a phone, or disable autostart.

Requires KOReader with LuaSocket (2019 or newer), and `unzip` for cover
extraction. Kindle's firewall is opened for the port and closed again on stop.

## Layout

```
kweb.koplugin/   the plugin itself
dev/             headless local KOReader, hot reload, end-to-end checks
docs/            screenshots
legacy/          the earlier standalone Go server, superseded by the plugin
```

## Development

`dev/README.md` covers the loop: `nix develop` brings a pinned KOReader 2026.03
(same build as the Kindle) plus `xvfb-run`/`unzip`/`curl`/`node`/`chromium`,
`dev/run-local.sh` runs it headless with the plugin symlinked in, `nix run .#e2e`
asserts against either that or a real device, `nix run .#ui-e2e` runs the
deterministic headless frontend suite against fixtures, `dev/mem.sh` measures
RSS against a synthetic library, and a `dev` marker file makes the Kindle
hot-reload changes without restarts.

## License

MIT
