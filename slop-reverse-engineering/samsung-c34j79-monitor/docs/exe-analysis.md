# `C34J79xWT.exe` — PE analysis

Target: `C34J79xWT.exe` (8,507,392 bytes / 8.5 MiB, PE32, x86, Windows GUI subsystem),
analysed read-only with radare2, binwalk, pefile, and `strings`. Not executed.

## Headline finding

**This EXE is not a firmware-flashing tool. It is a generic commercial
"WinZip Self-Extractor" (WZSFX) archive wrapper** whose payload is a Windows
**monitor driver package** (INF/CAT/ICM — resolution modes + ICC colour
profile) plus a bundled, unrelated **InstallShield 12 setup stub**
(`Samsung_MonSetup_091006.exe`). There is no DDC/CI, I2C, USB, HID,
`DeviceIoControl`, checksum, or signature-verification code anywhere in this
binary. It never talks to the monitor's update/ISP channel at all — see
§3 for the evidence.

This contradicts the working assumption that this EXE performs the firmware
flash of `m-J7934CGAA-1007.4[1CB6].Bin`. It almost certainly does not; that
flash path is handled entirely on-device (see §7).

---

## 1. PE structure

```
arch     x86        bits 32        class PE32
compiled Fri Aug  5 16:27:39 2016   (TimeDateStamp 0x57A44FAB / 1470410859)
subsys   Windows GUI                cc cdecl
lang     c           stripped false  static false   signed false
```

Sections (`iS` / pefile):

| Section    | Raw off  | Raw size  | VA         | VSize     | Perms | Notes |
|---|---|---|---|---|---|---|
| `.text`    | 0x1000   | 0x27000   | 0x401000   | 0x27000   | r-x | code |
| `.rdata`   | 0x28000  | 0x8000    | 0x428000   | 0x8000    | r-- | import table, RTTI |
| `.data`    | 0x30000  | 0x2000    | 0x430000   | 0x11000   | rw- | globals |
| `.rsrc`    | 0x32000  | 0xa000    | 0x441000   | 0x11000   | r-- | icons/dialogs/strings/manifest |
| `_winzip_` | 0x3c000  | 0x7e1000  | 0x44b000   | 0x7e1000  | r-- | **the embedded ZIP payload (8.2 MiB)** |

No PE overlay after the last section (`overlay: false` in `iI`) — the payload
is mapped as its own PE section named `_winzip_`, not appended raw data.

**Compiler / toolchain:** plain MSVC (rich-header/section layout consistent
with VC6–VC9-era MSVC, C not C++-heavy — RTTI mangled name
`.?AVCProgressDec@@` is the only C++-ish symbol found, i.e. one small
progress-dialog class). **Not MFC** — there is no `MFC42.DLL`/`MFCxx.DLL`
import, and the CRT is statically linked (no `MSVCRT.DLL` import; instead the
binary carries its own `HeapAlloc`/`TlsAlloc`/`InitializeCriticalSection`-based
CRT startup, typical of a statically-linked WinZip SFX stub).

**No VS_VERSIONINFO resource at all** (pefile: `no version info — 'PE' object
has no attribute 'FileInfo'`; `iV` in radare2 also returns nothing). No
`CompanyName`/`ProductName`/`FileVersion` strings anywhere in the file — this
stub was built completely unbranded.

### Imports (full list, `ii`)

Only 7 DLLs are imported, all everyday Win32/shell APIs — **nothing
device-I/O or crypto related**:

- `KERNEL32.dll` — 118 imports: `CreateFileA/W`, `ReadFile`, `WriteFile`,
  `CreateProcessW`, `LoadLibraryA/ExW`, file/dir enumeration
  (`FindFirstFileW`/`FindNextFileW`), `CreateDirectoryW`, `CopyFileW`,
  `DeleteFileW`, heap/TLS/CRT plumbing. **No `DeviceIoControl` import.**
- `GDI32.dll` — 12 imports (`CreateFontIndirectW`, `ExtTextOutW`,
  `CreateDCW`, `GetDeviceCaps`, …) — used to render the SFX progress/license
  dialog text.
- `ADVAPI32.dll` — **exactly one** import: `RegQueryValueW`.
- `SHELL32.dll` — 7 imports (`ShellExecuteW`, `SHBrowseForFolderW`,
  `CommandLineToArgvW`, `SHGetSpecialFolderLocation`, …) — used to launch the
  extracted setup and let the user pick an install folder.
- `USER32.dll` — 42 imports, all standard dialog/window-message APIs
  (`DialogBoxParamW`, `MessageBoxW`, `SendMessageW`, …).
- `COMCTL32.dll` — `InitCommonControls` only.
- `SHLWAPI.dll` — 4 path-helper imports (`PathCombineW`, `PathFileExistsW`, …).

Absent (checked explicitly, zero hits): `SETUPAPI.dll` (`SetupDiXxx`),
`HID.dll`, `WINUSB.dll`, `CFGMGR32.dll`, `CRYPT32.dll`, `WINTRUST.dll`,
`Dxva2.dll` (the standard Windows Monitor-Configuration/DDC-CI API,
`GetVCPFeatureAndVCPFeatureReply`/`SetVCPFeature` live here), and no
`DeviceIoControl` symbol at all. This rules out DDC/CI, USB/HID, and IOCTL
based device access from this binary.

---

## 2. Embedded resources & overlay

### binwalk

```
0        0x0       Windows PE binary, machine type: Intel x86
245914   0x3C09A   ZIP archive, file count: 4, total size: 8260354 bytes
```

The ZIP local-file-header (`PK\x03\x04\x14\x00…`) begins at file offset
`0x3C09A`, inside the `_winzip_` section (which starts at raw offset
`0x3c000`); the preceding ~0x9a bytes are WinZip SFX-internal compressed
config data, not zip content.

### Extracted ZIP contents (4 files, 8,260,354 bytes uncompressed)

```
    8714  03-20-2018 21:09   c34j79xwt.cat
     536  03-19-2018 15:21   C34J79xWT.icm
    3210  03-19-2018 15:21   C34J79xWT.inf
 9357573  07-14-2015 17:02   Samsung_MonSetup_091006.exe
```

(`unzip` reports "missing 245914 bytes" only because we sliced the archive
out of the middle of the host PE, which shifts the local-header vs.
central-directory offsets it expects; every entry still inflates correctly.)

- **`C34J79xWT.inf`** — standard Windows *Monitor*-class PnP driver INF
  (`Class=Monitor`, GUID `{4D36E96E-...}`), `DriverVer=03/18/2018,1.0`,
  `Provider=Samsung`. It defines three device IDs — `Monitor\SAM0F1C` (HDMI),
  `Monitor\SAM0F1D` (DP), `Monitor\SAM0F1E` (Thunderbolt) — and for each just:
  - `HKR,"MODES\3440,1440",Mode1,,"30-152,50-100,+,-"` (declares the
    3440×1440 ultrawide timing range),
  - `HKR,,ICMProfile,0,"C34J79xWT.icm"` (registers the colour profile),
  - `HKR,,DPMS,,1`.
  No firmware-related directives (no `AddService`, no driver binary copy —
  this INF installs *zero* executable driver code, only registry metadata +
  the ICC profile file).
- **`C34J79xWT.icm`** — a 536-byte Microsoft/ICC colour profile, PCS name
  `"Samsung C34J79x"`, device manufacturer `SEC`. Pure colorimetric data.
- **`c34j79xwt.cat`** — an Authenticode *security catalog* file (`.cat`),
  used by Windows to verify the INF/ICM pair are digitally signed/WHQL'd.
  This is Microsoft's standard driver-signing mechanism, not a
  Samsung-specific crypto scheme.
- **`Samsung_MonSetup_091006.exe`** (9,357,573 bytes) — a second, unrelated
  installer, identified via its own strings as an **InstallShield 12** setup
  stub (`InstallShield.OCISetupPlayer12`, `InstallShield\ISEngine12.0`,
  target `AppName=Samsung_MonSetup` / `MonSetup.exe`, "(c) Copyright 2004
  InstallShield Software Corporation"). `binwalk` shows it in turn contains
  further nested PE binaries (its own compressed InstallShield cabinet
  data — offsets `0x74AAD2`, `0x7D1A29`, `0x8C7555`). Grepping its full
  string table for `firmware`, `DDC/CI`, `MCCS`, `DeviceIoControl`,
  `SetupDiGet/Create*`, `hid.dll`, `WinUsb`, `DUALFW`, `1CB6`, `J7934`
  returns **zero matches** — nothing firmware- or protocol-related was found
  in it either. Its date (2015-07-14) and generic name suggest it is a
  general Samsung monitor-software installer bundled as a legacy
  fallback/companion app, not something tied to this specific firmware.

### Resource directory (`.rsrc`, via pefile `DIRECTORY_ENTRY_RESOURCE`)

```
WZ_MANIFEST  -> ADMIN_MANIFEST   (1503 bytes)   WinZip SFX admin manifest XML
RT_ICON      -> 9 icons (632–9640 bytes each)   WinZip SFX app icons
RT_DIALOG    -> 100 (638 B), 400 (402 B)        WinZip SFX license/progress dialogs
RT_STRING    -> 63,64,65,66,67,69,70,126,127    WinZip SFX UI text tables
RT_GROUP_ICON-> 1
RT_MANIFEST  -> 1 (1492 bytes)                  WinZip SFX asInvoker manifest
```

No `RT_RCDATA` and no unusual resource types — every resource is a normal
WinZip Self-Extractor GUI asset. **No embedded `.bin`/`.sys`/driver binary is
carried as a PE resource.**

### Manifest strings confirm the tool identity directly

Two embedded manifest XMLs (`.rsrc`, offsets `0x0003af88` and `0x0003b568`)
both read:

```xml
<assemblyIdentity processorArchitecture="X86" version="4.0.1221.0"
    type="win32" name="WinZipComputing.WinZip.WZSFX"/>
<description>WinZip Self-Extractor</description>
```

one requests `requireAdministrator`, the other `asInvoker` — the stub picks
whichever elevation level it needs depending on whether the extraction target
requires admin rights (system driver install directories do).

Other `.rsrc` strings corroborate this is the retail(-unregistered) WinZip
SFX engine, e.g. (offset `0x00033080`):

> "This copy of WinZip Self-Extractor is NOT LICENSED for distribution. …
> The registered version does not display this message."

and (offset `0x00034680`):

> "Error: Data header not recognized to %s. A newer version of WinZip
> Self-Extractor may be required or the password is incorrect."

---

## 3. Update protocol / transport

**No transport was found.** Systematic string and import searches turned up
no hits for any of: `DDC`, `MCCS`, `VCP` (aside from the incidental substring
`D2VCP`/`VCpt!` inside unrelated compressed/packed bytes — not real strings),
`I2C` (only an unrelated `I2c\)` byte fragment), USB VID `04e8`, HID report
IDs, GPIO, ISP, or any IOCTL constant table. There is no `DeviceIoControl`,
`SetupDiEnumDeviceInterfaces`, `HidD_*`, `WinUsb_*`, or `Dxva2` (the Win32
Monitor-Configuration/DDC-CI API) import anywhere in the import table. No
opcode/command tables, no "enter update mode" / "erase" / "write block" /
"verify" logic, and no ACK-handling code exist in this executable — because
the executable never opens a device handle to the monitor at all. Its only
I/O is standard filesystem I/O (`CreateFileA/W`, `ReadFile`, `WriteFile`,
`CopyFileW`) used to unpack its own ZIP payload to disk and optionally launch
the nested installer via `CreateProcessW`/`ShellExecuteW`.

Conclusion: **this EXE's entire job is "unzip an INF/CAT/ICM driver package
(+ a bundled second installer) to disk and invoke the Windows driver
install / setup UI."** It is a distribution wrapper, not a device-control
program.

---

## 4. Checksum / CRC / signature

- No `CRYPT32.dll` / `WINTRUST.dll` / `bcrypt.dll` import — no RSA/SHA/hash
  routines are implemented or called from this binary.
- No embedded public key, certificate blob, or PEM/DER byte pattern found in
  `.rdata`/`.data`.
- The only "signature" artifact present is `c34j79xwt.cat`, a Windows
  Authenticode **security catalog** — this is Microsoft's standard
  driver-package signing container (used for WHQL/attestation signing of the
  INF), verified entirely by the OS's own driver-signing subsystem, not by
  custom code in this EXE.
- Consistent with the companion firmware analysis already in
  `docs/firmware-format.md`: the firmware file's only "checksum" is the
  16-bit additive sum encoded in its filename (`[1CB6]` = `sum(bytes) &
  0xFFFF`), which is verified by neither this EXE nor (apparently) any
  cryptographic mechanism — it is a plain integrity tag, not a security
  control, and it lives entirely outside this EXE's code.

**No RSA/SHA signature verification and no embedded key material exist in
`C34J79xWT.exe`.**

---

## 5. Version / model handling

Searched the whole file for `J7934`, `1007.4`, `1CB6`, `DUALFW` — **zero
hits**. The only model/version-shaped strings present are the four
extracted-file names themselves (`c34j79xwt.cat`, `C34J79xWT.icm`,
`C34J79xWT.inf`), which are just filenames inside the ZIP directory, not
parsed/compared version logic. There is no model-gating code in this binary
— it doesn't know or care what monitor is attached; it simply drops driver
files onto disk. All real model/version identification (`J7934CGAA`,
`1007.4`, the `[1CB6]` checksum) lives in the **firmware file itself** and in
the INF's device IDs (`Monitor\SAM0F1C/1D/1E`), not in any comparison logic
inside this executable.

---

## 6. Debug / hidden functionality

- No `.pdb` path strings, no debug directory content of note, no
  "service mode" / "factory mode" / hidden dialog strings found.
- `RT_DIALOG` resources are limited to two dialogs (IDs 100, 400) sized 638 B
  and 402 B — consistent with WinZip SFX's standard "license/extracting"
  and "confirmation" dialogs, not a hidden diagnostics UI.
- Command-line handling is entirely WinZip SFX's own generic switches
  (silent extraction, target path, auto-run) — no Samsung-specific or
  firmware-specific flags exist because there is no firmware logic in this
  binary to gate.
- `RegQueryValueW` (the sole registry API imported) is almost certainly
  WinZip SFX checking `HKCU/HKLM` for a previously-configured install path or
  for an installed WinZip license — unrelated to the monitor.

No hidden firmware/factory functionality exists in this EXE, because it
contains no firmware-handling code at all.

---

## 7. What this means for the actual firmware-flash mechanism

Given (a) the exhaustive absence of any DDC/CI, I2C, USB, or HID transport
code in this Windows tool, and (b) the firmware image's own structure
already documented in `docs/firmware-format.md` — every one of the 16 code
banks carries an `ACK` marker (`41 43 4B 07 FE F8`), a `55 55 AA AA` sync
pattern, and a `DUALFW` A/B-bank marker at `+0x100`, plus a dedicated
serial-port interrupt vector (`LJMP 0x389A` at `+0x023`) — the update path
for this monitor is almost certainly **entirely on-device**: the firmware
`.bin` is copied to a USB mass-storage device, inserted into the monitor,
and the monitor's own 8051 MCU (which already contains the ACK/DUALFW
bootloader logic) reads and flashes it itself via its internal UART/ISP
path, with no PC-side DDC/CI or USB-device driver transport required. This
is consistent with why `C34J79xWT.exe` — the file that was expected to be
"the firmware updater" — turns out to only install a display driver +
colour profile: **there may be no separate PC-side flashing utility for this
model**, or it ships elsewhere (e.g. bundled inside the untouched
`Samsung_MonSetup_091006.exe` sub-installer, which was not fully unpacked/
disassembled here since string-search across its full body already ruled out
any firmware-protocol content).

This is inferred from indirect evidence (bootloader markers in the firmware
image + total absence of transport code here), not directly observed device
I/O — flagging it as an inference rather than a confirmed mechanism.

---

## Verification commands used

```sh
nix run nixpkgs#radare2 -- -q -c 'iI' C34J79xWT.exe
nix run nixpkgs#radare2 -- -q -c 'iS' C34J79xWT.exe
nix run nixpkgs#radare2 -- -q -c 'ii' C34J79xWT.exe
nix run nixpkgs#radare2 -- -q -c 'iz~...' C34J79xWT.exe
nix run nixpkgs#binwalk -- C34J79xWT.exe
python3 -c "…slice ZIP at 0x3C09A…"        # extracted the 4-file ZIP payload
unzip -o embedded.zip
uv run --with pefile python3 - <<'EOF' … # sections, resources, version info
```

## Files referenced

- `/Users/cmcbride/homebase/code/github.com/carterworks/samsung-monitor-control/C34J79xWT.exe`
- `/Users/cmcbride/homebase/code/github.com/carterworks/samsung-monitor-control/extracted/m-J7934CGAA-1007.4[1CB6].Bin`
- `/Users/cmcbride/homebase/code/github.com/carterworks/samsung-monitor-control/docs/firmware-format.md` (prior work, cross-referenced in §7)
