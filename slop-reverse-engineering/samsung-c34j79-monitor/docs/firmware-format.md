# Samsung C34J79 firmware image format

Target file: `m-J7934CGAA-1007.4[1CB6].Bin` (distributed inside `...-SVC.zip`).

- Model code: **J7934CGAA** (marketing name C34J79x / C34J79xWT).
- Firmware version: **1007.4**.
- `[1CB6]` in the filename: **16-bit additive checksum** of the whole image
  (`sum(all bytes) & 0xFFFF == 0x1CB6`). Verified by `tools/checksum_probe.py`.
  It is NOT a CRC and carries no cryptographic protection.
- Size: exactly **1 MiB (0x100000)**. SHA-256
  `17f0cafe59ed74ca230ddcc0860823a8a0b50e2b8f0040e7d607d4b55603c813`.

## CPU / architecture

The image is **8051 / MCS-51 machine code** (verified by opcode decode in radare2
`-a 8051`). This is the monitor's scaler / main MCU firmware — it contains the full
multilingual OSD menu text (e.g. "All the menu settings will be reset",
"Your monitor is about to turn off", "On Time:", "Cycle:").

## Code banking: 16 banks × 64 KiB

The 8051 core only addresses 64 KiB of code directly, so the 1 MiB image is split
into **16 code banks of 0x10000 bytes each**. Every bank begins at a 64 KiB
boundary and repeats the low interrupt-vector region so that the vectors are valid
regardless of which bank is currently mapped.

Per-bank fixed markers (present at the same offset inside every one of the 16 banks):

| Offset in bank | Bytes | Meaning |
|---|---|---|
| `+0x000` | `02 01 06` | `LJMP 0x0106` — reset vector, jumps *over* the magic block |
| `+0x00B` | `02 00 26` | `LJMP 0x0026` — timer-0 interrupt vector (shared) |
| `+0x013` | `02 2D 2A` | `LJMP 0x2D2A` — timer-1 / int vector |
| `+0x016` | `55 55 AA AA` | signature pattern |
| `+0x01A` | `41 43 4B 07 FE F8 00 00` | **`ACK`** marker + params |
| `+0x023` | `02 38 9A` | `LJMP 0x389A` — **serial-port interrupt** (UART/ISP path) |
| `+0x100` | `44 55 41 4C 46 57` | **`DUALFW`** magic (dual-firmware marker) |

Only the first 6 bytes (`02 01 06 02 25 0d`) are byte-identical across all banks;
below the shared vectors each bank carries its own code, so this is a banked layout
with per-bank low memory, not a simple common-area overlay.

The `55 55 AA AA` + `ACK` + `DUALFW` block at the head of every bank is the header
the on-device updater/bootloader keys on to recognize a valid image and its two
firmware slots (see below).

## Dual-firmware ("DUALFW") A/B scheme

The `DUALFW` magic at `+0x100` in every bank marks this as a dual-bank / failsafe
image: the MCU keeps two firmware copies and updates the inactive one, so a failed
flash cannot brick the panel. The active-slot selection logic lives in the boot code
(`LJMP 0x0106` reset path) — analysed in `docs/firmware-code.md`.

## Notable string locations

- `0xD4FD0`: `J7934...1007` — model + version banner (bank 13).
- Multilingual OSD text: throughout banks 10–13 (highest entropy / lowest 0xFF fill).

## Integrity / security summary (image level)

- Integrity = one 16-bit additive checksum in the *filename* only. Trivially forgeable.
- No signature, no hash, no public key material found in the image header.
- See `docs/security.md` for the full secure-boot / signature analysis.

## Reproduce

```
python3 tools/checksum_probe.py extracted/m-J7934CGAA-1007.4\[1CB6\].Bin
python3 tools/fw_structure.py  extracted/m-J7934CGAA-1007.4\[1CB6\].Bin
```
