# 8BitDo Ultimate 2 Bluetooth (80ND)

Independent firmware analysis and update tooling for the 8BitDo Ultimate 2
Bluetooth controller and its USB adapter.

## Documentation

- [Firmware network API and downloader](docs/network-api.md)
- [Firmware container and static analysis](docs/firmware-format.md)
- [Decrypted firmware and custom-image construction](docs/decrypted-firmware.md)
- [80ND HID update protocol](docs/update-protocol.md)
- [Protocol and product-function surface inventory](docs/protocol-surfaces.md)
- [Security properties](docs/security.md)
- [Hidden, debug, and recovery paths](docs/hidden-debug.md)
- [Other updater protocols bundled by Ultimate Software](docs/bundled-update-protocols.md)
- [Official updater artifact and subsystem inventory](docs/updater-inventory.md)

The adapter is fully decrypted and re-encryptable. The controller uses a
different YiChip secure-flash transform that remains unresolved. The
documentation distinguishes these boundaries rather than generalizing one
product's result to the other.

## Key Results

| Area | Result |
|---|---|
| Controller firmware | Two records: `0x6010` secondary and `0x600f` application |
| Adapter firmware | Decrypted JieLi BR23/AC695X JLFSv2; embedded chipkey `0x2f1b` |
| Transfer integrity | CRC-16/MODBUS per HID chunk; controller also compares 4 KiB page CRCs |
| API `md5` | MD5 of decimal file size, not firmware content |
| Host signature check | None for 80ND firmware |
| Outer signature/checksum | None visible in the `.dat` container |
| Adapter secure boot | CRC-only JLFS/bootloader; no asymmetric signature found |
| Controller secure boot | YiChip `YC3121-L` RSA capability; 8BitDo enablement unresolved |
| Hidden access | Control-click local `.dat` picker; documented/manual boot modes |
| Live state | Controller 1.04, adapter 1.03; stable 2.00 and beta 2.01 controller updates available |

## Utility

The CLI uses the current HTTPS API, enforces the advertised file size, and
reports content MD5 and SHA-256. The vendor field named `md5` is actually MD5 of
the decimal file-size string, not of the firmware content. The downloader
validates that convention but does not misrepresent it as content integrity.

```sh
uv run eightbitdo-80nd products
uv run eightbitdo-80nd catalog
uv run eightbitdo-80nd download --version 2.00
uv run eightbitdo-80nd catalog --type 98
uv run eightbitdo-80nd inspect firmware/80nd/2.00/9f6028ffdc529bf958fedea0dc133bf2.dat
uv run eightbitdo-80nd unpack-adapter firmware/80nd-adapter/1.03/04e498a9-f9e7-4ad5-b9bd-4fcafe091b3c.dat work/adapter-unpacked
uv run eightbitdo-80nd repack-adapter firmware/80nd-adapter/1.03/04e498a9-f9e7-4ad5-b9bd-4fcafe091b3c.dat work/adapter-unpacked/files/app.bin work/custom-adapter.dat
uv run eightbitdo-80nd devices
uv run eightbitdo-80nd probe controller
uv run eightbitdo-80nd probe adapter
```

`products`, `catalog`, `download`, `inspect`, and `devices` do not open a USB
device. `probe` sends only the read-only internal-product-ID request.
`flash-controller` and `flash-adapter` require the explicit
`--yes-i-understand-this-writes-firmware` flag.

Neither flash command has been run against the attached hardware. Read-only
identity probes dynamically returned controller PID `0x600f` and adapter PID
`0x6011`. The controller reports version 1.04 and has a downloaded 2.00 update;
the adapter reports current version 1.03.

## Development

Native analysis tools are pinned by `flake.lock`:

```sh
nix develop
```

Python environments, locking, tests, and builds use `uv`:

```sh
uv sync
uv run pytest
uv build
```

One-off JavaScript analysis tools are run with `pnpm dlx`; no Node dependency
tree is required by the updater itself.
