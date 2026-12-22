# Samsung C34J79 firmware — reverse-engineering notes & tools

Reverse engineering of the firmware and "update utility" that ship for the Samsung
**C34J79x / C34J79xWT** (34" ultrawide Thunderbolt-3 monitor, internal project **MGA**),
plus static + dynamic cross-validation against the actual attached monitor.

Inputs (gitignored — bring your own):
- `C34J79xWT.exe` — Samsung's Windows download for this model.
- `m-J7934CGAA-1007.4[1CB6]-SVC.zip` → `m-J7934CGAA-1007.4[1CB6].Bin` — the firmware.

Extracted driver artifacts (committed, `driver/`):
- `driver/C34J79xWT.icm` — the ICC color profile pulled from the `.exe`.
- `driver/c34j79xwt.cat` — the WHQL Authenticode catalog that signs the driver package.
  See `docs/color-profile-and-catalog.md`.

## Headline findings

1. **The `.exe` is not a flasher.** It is a WinZip self-extractor containing the
   monitor's Windows **PnP driver INF + ICC color profile + signing catalog** (and an
   unrelated bundled installer). No DDC/USB/HID/flash code at all.
   → `docs/exe-analysis.md`
2. **The firmware is 8051 scaler code**, 1 MiB = **16 code banks × 64 KiB**, with a
   `DUALFW` A/B failsafe marker and an `ACK`/`55 55 AA AA` header in every bank.
   → `docs/firmware-format.md`
3. **Updates are done by the monitor itself from a USB flash drive** (OSD →
   *Software Update → via USB*). The firmware contains a FAT parser and an SPI-NOR
   flash programmer (detects Macronix/Winbond/SST/EON/… by JEDEC id). There is **no
   PC↔monitor wire protocol** on the consumer path. → `docs/update-protocol.md`
4. **Integrity = one 16-bit additive checksum** (`[1CB6]` in the filename). **No
   signature, no hash, no keys, no secure boot** — every crypto-looking string is a
   substring of a localized menu word. → `docs/security.md`
5. **Hidden factory "Service Function" menu**: version/MCU/panel ids, hour meters,
   `FlashEraseTimes`, link EQ tuning, per-preset white-balance gains, Store mode,
   CA-310 grayscale calibration, Self-Diagnosis. → `docs/hidden-features.md`
6. **Live monitor**: EDID reads fine over DP-AUX (I2C 0x50); DDC/CI (I2C 0x37) is
   present but returns only Null Messages → **no working MCCS/VCP surface**.
   → `docs/dynamic-analysis.md`

## Documents

| File | Contents |
|---|---|
| `docs/firmware-format.md` | image container: banking, checksum, DUALFW, vectors |
| `docs/firmware-code.md` | 8051 disassembly: boot/slot select, SPI flash driver, USB update routine, service-menu trigger, UART ISP |
| `docs/update-protocol.md` | the USB update flow, validation, failsafe, host-side tooling |
| `docs/security.md` | integrity/authenticity/secure-boot analysis + attack surface |
| `docs/hidden-features.md` | factory Service menu, calibration, self-diagnosis |
| `docs/exe-analysis.md` | proof the `.exe` is a driver/ICC package, not a flasher |
| `docs/color-profile-and-catalog.md` | decoded ICC profile + WHQL Authenticode catalog (`driver/`) |
| `docs/dynamic-analysis.md` | live DDC/EDID probing of the attached monitor |

## Tools

| Tool | Purpose |
|---|---|
| `tools/fwtool.py` | inspect / verify / extract / repackage the firmware image |
| `tools/ddc_probe.m` | read-only Apple-Silicon DDC/CI + raw-I2C probe (IOAVService) |
| `tools/checksum_probe.py` | brute-forces the `[XXXX]` tag → proves it's a 16-bit sum |
| `tools/fw_structure.py` | bank/duplication/marker overview of the image |

## Reproduce

```sh
unzip m-J7934CGAA-1007.4\[1CB6\]-SVC.zip -d extracted/

# image container + integrity
python3 tools/fwtool.py info extracted/m-J7934CGAA-1007.4\[1CB6\].Bin

# live monitor (macOS, Apple Silicon), read-only
clang -fobjc-arc -fmodules -o tools/ddc_probe tools/ddc_probe.m \
      -framework Foundation -framework IOKit -framework CoreGraphics
tools/ddc_probe rd 50 00 128     # EDID
tools/ddc_probe get 10           # DDC/CI (returns Null Message on this panel)
```

RE tooling used: `radare2 -a 8051`, `binwalk`, `strings`, all via `nix run nixpkgs#…`.

> Authorized security research on the owner's own hardware. All live interaction with
> the monitor is **read-only** (EDID / DDC-Get). No on-device firmware flashing is
> performed by anything in this repo.
