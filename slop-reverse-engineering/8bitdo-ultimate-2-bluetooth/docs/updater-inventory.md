# Official Updater Inventory

## Artifacts

| Artifact | Format | Version | SHA-256 |
|---|---|---:|---|
| macOS main executable | Universal Mach-O, x86-64 + arm64 | 1.0.19 build 20 | `d712a0d39f5f8863b899bb7d9e892610496e23fa474440ffbf918c7a054b7cdd` |
| Windows main executable | .NET single-file x86 bundle | 1.34 | `b2e925e74604a058268f0b80e23ed8e7dbc405ba29c0bd6b3c0d99ef9fb6f813` |
| Windows PDB | Portable/Roslyn symbols | 1.34 | `8389985edd271cf1d166a63b1ede4921dac77a16abc42b1cfe2d86acbc68fca2` |
| macOS RTKCFU | Universal Mach-O Swift framework | bundled | `7b0db77607bdbda8928bace7385147b8ffe6c7f3f77eb11a3fd53c4b4a2305ca` |
| Windows RTKHIDKit | PE32 x86 DLL | bundled | `06c8212430cfe91b50019c86c2ecea3ea4ef5bdc74995e693007bcc381ac25f9` |
| Windows dfu4 | PE32 x86 executable | bundled | `8031f25174bf82e18611cdecadf8748c36f9c96c9127fc43e3190d56e31c10fb` |

The Windows bundle manifest contains 453 files. Its application entry starts at
bundle offset `0x15d000`; removing the entry's 8 KiB prefix exposes the managed
PE accepted by `ilspycmd`. The shipped PDB discloses source names including
`VIDPID.cs`, `HttpTool.cs`, `UpdatePage.xaml.cs`, `UltimateBTAdvance.cs`, and
`UltimateBTAdvance2.cs`.

The macOS binary retains substantial Swift/Objective-C metadata and source path
strings. Relevant leaked paths include:

```text
/Users/dev/Desktop/Mac_V2_New/UltimateV2/SystemUpdate/Ultimate2UpdateVC.swift
/Users/dev/Desktop/Mac_V2_New/UltimateV2/S80ND/Update/S80NDUpdateVC.swift
```

## 80ND Components

macOS classes and resources:

```text
S80NDConfigVC
S80NDFunctionVC
S80NDUpdateVC
S80NDSendDataManager
S80NDConfigManager
S80NDCacheManager
S80NDMacroCacheManager
S80NDUpdateVC.nib
S80NDFunctionVC.nib
```

`S80NDUpdateVC` contains separate first, second, and third data arrays and
headers, boot-completion state, version-write state, and a receiver updater. It
is therefore a multi-component wrapper rather than one generic firmware writer.

Windows identifies the family through constants rather than the text `80ND`:

| Symbol | Value |
|---|---:|
| `VIDPID.VID` | `0x2dc8` |
| `PID_Xinput` | `0x310b` |
| `PID_UltimateBT2` | `0x600f` |
| `PID_UltimateBT2RR` | `0x6011` |

`UpdatePage.getType()` maps `0x600f` to catalog type 97 and `0x6011` to type
98. Shared runtime PID `0x310b` is interrogated over HID before classification.

## Update Engines

The package contains at least three distinct firmware mechanisms:

| Engine | Products/surface | Documentation |
|---|---|---|
| Custom 63-byte HID flash commands | 80ND and several newer 8BitDo products | [80ND protocol](update-protocol.md) |
| Microsoft CFU over HID | Realtek-supported component devices | [Bundled protocols](bundled-update-protocols.md) |
| Legacy Realtek 33-byte DFU | `.jfw`, HEX, raw Realtek targets | [Bundled protocols](bundled-update-protocols.md) |

Treating these as one protocol would produce incorrect report IDs, checksums,
file formats, and security conclusions.

## Application Update

macOS uses Sparkle 2.8.1 with locale-dependent appcasts:

```text
https://support.8bitdo.com/upfiles/Ultimate-Software-V2/appcast.xml
https://support.8bitdo.cn/upfiles/Ultimate-Software-V2/appcast.xml
```

The embedded Ed25519 public key is:

```text
kX3TxBI3gyT/pAjQ4w7gEnfNVe5BP0XeCvcBjuxVq08=
```

On 2026-08-31 the feed's current item was version 1.0.19/build 20 with an
Ed25519 enclosure signature. This security boundary applies only to the app.

Windows performs application-version checks through
`/client/soft/checkversion?soft_type=4&version=134` and ships a separate managed
`data/Autoupdate.exe`.

## Network And Privacy Surface

The software talks to locale-selected `.com`/`.cn` support APIs, firmware file
URLs returned by those APIs, app-update feeds, and download/activity telemetry.
The macOS bundle also includes Firebase frameworks. `NSAllowsArbitraryLoads` is
enabled. See [network-api.md](network-api.md) for exact requests.
