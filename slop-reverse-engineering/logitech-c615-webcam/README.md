# Logitech HD Webcam C615

Reverse engineering notes and tooling for the Logitech HD Webcam C615.

## Attached Device

The initial read-only macOS enumeration identified:

| Field | Value |
| --- | --- |
| USB product | HD Webcam C615 |
| Vendor ID | `0x046d` (Logitech) |
| Product ID | `0x082c` |
| USB device release | `0x0011` |
| USB version | `0x0200` |
| Device class | `0xef` (miscellaneous/composite) |
| Device subclass | `0x02` |
| Device protocol | `0x01` |
| Serial number | `80EC2840` |

The camera enumerates as a USB 2.0 UVC device. No mutating command has been
sent to it.

## Safety Boundary

Live-device tooling is read-only by default. Firmware writes, bootloader entry,
device resets, and vendor-specific state changes must require an explicit flag
and are not used during initial analysis.

Vendor installers, firmware images, extracted binaries, and scratch analysis
live under the ignored `vendor/` and `work/` directories and must never be
committed. Reproducible metadata, documentation, parsers, and tests belong in
the tracked project tree.

## Tools

Enter the pinned environment and enumerate the attached C615 without changing
its configuration:

```sh
nix develop
uv run logitech-c615 identify
```

The `firmware-info` command sends only UVC `GET_CUR` requests for the version
and CRC controls. On macOS, the system UVC driver can deny libusb access while
the camera is attached to the normal camera stack:

```sh
uv run logitech-c615 firmware-info
```

Run tests with `uv run pytest`.

On macOS, `tools/mac_read_info.m` uses the extracted Logitech framework to
perform the same GET-only queries without detaching Apple's UVC driver. Build
the x86_64 probe inside the extracted application bundle and run it through
Rosetta:

```sh
nix develop -c clang -arch x86_64 -mmacosx-version-min=10.13 \
  tools/mac_read_info.m \
  -F 'work/macos/expanded/LogiCameraSettings_app.pkg/Payload/Camera Settings.app/Contents/Frameworks' \
  -Wl,-rpath,@executable_path/../Frameworks \
  -framework LogitechWebcamComponent -framework Foundation \
  -o 'work/macos/expanded/LogiCameraSettings_app.pkg/Payload/Camera Settings.app/Contents/MacOS/c615-read-info'
arch -x86_64 \
  'work/macos/expanded/LogiCameraSettings_app.pkg/Payload/Camera Settings.app/Contents/MacOS/c615-read-info'
```

The initial result is retained in `captures/vendor-framework-probe.txt`.

## Research Status

| Path | Contents |
| --- | --- |
| `docs/updater-inventory.md` | Official artifacts, hashes, signatures, package layouts, and C615 applicability |
| `docs/device-protocol.md` | Live identity, USB surfaces, XU controls, and confirmed GET protocol |
| `docs/security.md` | Transport, signature, local-service, secure-boot, and unresolved security properties |
| `src/logitech_c615/` | Independent read-only USB/UVC inspection implementation |
| `captures/` | Reproducible live USB and firmware-metadata evidence |
| `tools/mac_read_info.m` | GET-only macOS cross-check using the extracted vendor framework |

## Vendor Sources

- [C615 downloads](https://support.logi.com/hc/en-us/articles/360024846573--Downloads-HD-Webcam-C615)
- [Camera Settings 2.5.17 for Windows](https://support.logi.com/hc/en-us/articles/360025285773-Camera-Settings)
- [Camera Settings 3.0.23 for macOS](https://support.logi.com/hc/en-us/articles/360056416454-Camera-Settings)
