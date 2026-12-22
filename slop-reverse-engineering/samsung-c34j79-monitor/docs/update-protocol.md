# Firmware update protocol

## Summary: the update path is a USB flash drive, read by the monitor itself

The Windows `C34J79xWT.exe` in this directory is **not** a flasher — it is a WinZip
self-extractor holding the monitor's PnP driver INF, ICC profile and signing catalog
(see `docs/exe-analysis.md`). There is no PC→monitor firmware transport in it, and the
monitor exposes no working DDC/CI VCP surface over the cable (`docs/dynamic-analysis.md`).

The real update mechanism lives inside the scaler firmware. Evidence (verified strings
and code, see `docs/firmware-code.md`):

- OSD flow strings (bank 11): **"Software Update"**, "Update now", *"update via USB?"*,
  "Check for updates", *"From version … to version … update?"*, **"No valid update
  files found — check the USB device and try again"**, *"The device software version is
  newer than the update file"*, "Updating product software", "The product will turn
  itself off and on after the update."
- A **FAT filesystem parser** in the firmware (bank 6): the FAT BPB OEM tag
  `MSDOS5.0` and a USB host stack (`USBSTS %08lX`, `USBC`, "HC SendPort").
- An **SPI-NOR flash programmer** (bank 6) with a JEDEC manufacturer-name table:
  `PMC`, `MXIC` (Macronix), `SST`, `WINB` (Winbond), `AMIC`, `EON`, `FUDA` (Fudan),
  `ESMT`. The 1 MiB image is a dump of this SPI flash.

So a user updates by copying the update `.Bin` to a USB stick, plugging it into the
monitor's USB hub, and choosing **System → Software Update → Update via USB** in the
OSD. The monitor's MCU mounts the FAT volume, finds the update file, validates it,
programs its own SPI flash, and reboots.

## The update file

- Container: the `-SVC.zip` holds a single `m-<model>-<version>[<checksum>].Bin`,
  here `m-J7934CGAA-1007.4[1CB6].Bin` (see `docs/firmware-format.md`).
- The firmware embeds the matching banner `m-J7934CGAA-1007.4` at 0xD4FCE inside an
  `SDC  34 … TABLEID002` info block, used to display the *current* version and to
  gate the update (model/version match + no-downgrade).
- `[1CB6]` is the **16-bit additive checksum** of the whole 1 MiB image
  (`sum(bytes) & 0xFFFF`). `tools/fwtool.py verify` reproduces it.

## Validation performed before flashing (in order of certainty)

1. **Checksum** — 16-bit additive sum over the image, compared to an expected value.
   Trivial, non-cryptographic. The value the filename encodes *is* exactly this sum
   (verified by `tools/fwtool.py`). Caveat: the in-firmware accumulate-and-compare
   loop itself was **not located** in code (cross-bank indirection); its use is
   corroborated by the filename tag, not yet by a traced disassembly (`firmware-code.md` §3).
2. **Model / version gate** — the OSD strings show an explicit version comparison and
   an anti-downgrade path ("device version is newer than the update file"), and a
   wrong-model image is rejected ("No valid update files found"). This is
   **string/behavioral evidence**; the file-selection and version-parse code was not
   traced. Whether selection is by filename prefix (`m-J7934…`), by the internal
   `DUALFW` header magic, or "first matching file" is **not established**.
3. **No authenticity check** — there is **no signature, no hash (SHA/MD5), no RSA/ECDSA,
   no AES, and no embedded key material** anywhere in the image (`docs/security.md`).
   The boot path was traced instruction-by-instruction and does only a plaintext
   `DUALFW` magic compare — no crypto. A correctly-checksummed, right-model image is
   accepted.

### SPI-NOR flash programmer (verified, bank 6)

The firmware programs an external SPI NOR flash it identifies by JEDEC id. Traced and
cross-validated command sites (file offsets): **RDID `0x9F`** at `0x68F34` (reads 3 id
bytes, `FF FF FF` ⇒ no device, special-cases Winbond `0xEF`), **Write-Enable `0x06`**
at `0x68D06`, **4 KiB Sector-Erase `0x20`** at `0x6A6C6`. Only 4 KiB sector erase was
found — no 32/64 KiB block or chip erase. A byte at XDATA `0x0759` is
read-incremented-written right after each erase — the **`FlashEraseTimes`** wear
counter shown in the Service menu.

## Dual-firmware ("DUALFW") failsafe

Every bank carries the `DUALFW` magic at `+0x100`. The boot code at reset
(`LJMP 0x0106`) compares a 6-byte `DUALFW` descriptor expected at code address
`0xEFF0` against the resident magic at `0x0100`, then reads a flag byte at `0xEFF6`
whose value (0x08 / 0x10 / other) drives port-1 strap bits — i.e. an **A/B slot /
boot-mode selector**. In this single service image the `0xEFF0` descriptor is blank
(0xFF), so the marker is written by the updater when a valid alternate slot exists.
This is the failsafe that lets a botched flash fall back to the known-good copy.
The Service menu exposes a **`FlashEraseTimes`** counter (flash-wear / update count).

## The UART ISP path (factory / service)

The serial-port interrupt vector is `LJMP 0x389A`. Its ISR was fully traced
(`docs/firmware-code.md` §5): a bank-independent, interrupt-driven UART byte relay
between `SBUF` and two XDATA ring buffers (55-byte RX at `0xA600`, 15-byte TX at
`0xA734`). This is the front end of a serial console / ISP path reachable over the
board's debug UART with a service jig — not over the display cable. The **higher-level
command protocol above the ISR (framing, opcodes, ACK/NAK, baud, any flash-write-over-
UART) was not recovered** and is not asserted. The `55 55 AA AA`+`ACK` block at bank
`+0x16` is a static firmware-image marker, not live handshake bytes.

## Implementing "our own update utility"

Because the flash is written by the monitor's own firmware from a USB stick (no
host-side wire protocol exists on the consumer path), an equivalent "update utility"
on the host is necessarily an **image-preparation and validation tool**, provided here
as `tools/fwtool.py`:

```
python3 tools/fwtool.py info      m-J7934CGAA-1007.4\[1CB6\].Bin   # summary + checksum OK
python3 tools/fwtool.py verify    m-J7934CGAA-1007.4\[1CB6\].Bin   # exit 0 if tag matches
python3 tools/fwtool.py extract   image.Bin 6 bank6.bin            # pull a 64 KiB bank
python3 tools/fwtool.py repackage edited.Bin out/                  # re-tag with correct sum
```

`repackage` recomputes the 16-bit checksum and writes `m-<model>-<ver>[<sum>].Bin`,
which is exactly the name/format the monitor's USB update flow expects. To actually
flash, copy that file to a FAT USB stick and use the OSD Software Update menu.

> Writing firmware is inherently destructive to the device. This repo does not perform
> any on-device flash. The DUALFW failsafe and the fact that a mis-checksummed image is
> rejected are your safety nets; a genuine Samsung image for this exact model remains
> the only image validated to boot.
