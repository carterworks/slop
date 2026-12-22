# Dynamic analysis of the live monitor (non-mutating)

Host: Apple M-series Mac (arm64), macOS. Monitor connected over Thunderbolt 3.
All transactions here are **reads only** (EDID reads and DDC/CI *Get* requests).
No monitor state was changed.

## Transport

On Apple Silicon the display I2C / DP-AUX channel is reached through the private
`IOAVService` API. `tools/ddc_probe.m` binds to the external display's
`DCPAVServiceProxy` (the registry node with `Location == "External"`) via
`IOAVServiceCreateWithService`, then uses `IOAVServiceReadI2C` /
`IOAVServiceWriteI2C`. The DP link runs through an Apple DPTX / Parade DP-TCON
retimer (`AppleParadeDP825TCON`, `AppleAUXDPTX` seen in the IORegistry).

I2C slave addresses on the link:

| 7-bit addr | 8-bit | Purpose | Result |
|---|---|---|---|
| `0x50` | `0xA0` | EDID / E-DDC | **Works** — returns valid EDID |
| `0x37` | `0x6E` | DDC/CI (MCCS/VCP) | Present but returns only Null Messages |

## EDID (read from slave 0x50)

Captured in `analysis/edid_base.txt`:

- Manufacturer `SAM` (0x4C2D), product code `0x0F1E`, serial `0x43575353`.
- Manufactured week 50 / 2021. EDID 1.4, digital, gamma 2.2.
- Descriptors: model name **`C34J79x`** (0xFC), unit serial **`H4ZRC01228`** (0xFF),
  range limits 50–100 Hz (0xFD).
- 1 extension block advertised (byte 126 = 0x01). The extension is a standard
  **CTA-861 rev 3** block (video SVDs incl. 1080p/720p, LPCM 2-ch audio at 32/44.1/48
  kHz, front-L/R speaker allocation, plus the 3440×1440 detailed timings). It contains
  **no Samsung vendor-specific data block** — nothing hidden in the EDID.

This matches the firmware/driver metadata: model J7934 / `SAM0F1E` (the Thunderbolt
variant in the driver INF — HDMI is `SAM0F1C`, DP `SAM0F1D`, TBT `SAM0F1E`).

## DDC/CI (slave 0x37): no functional MCCS

Every `Get VCP Feature` request (opcode 0x01, any code 0x00–0xFF, checksum-correct,
request written 1–3× with 15–80 ms settle) returns the same 3 bytes:

```
6E 80 BE      # DDC/CI Null Message: src 0x6E, length 0x80 (P=1,len=0), cksum 0xBE
              # cksum = 0x50 ^ 0x6E ^ 0x80 = 0xBE  (0x50 = read address seed)
```

A raw read of slave 0x37 with no preceding request returns the same Null Message, so
`0x6E 0x80 0xBE` is simply the scaler's idle "nothing pending" state. **The monitor
does not expose a working DDC/CI VCP read interface** — consistent with this Samsung
C-series panel being joystick/OSD-controlled with DDC/CI effectively disabled.

Implication: there is no host-side MCCS surface to enumerate here, and (per
`docs/exe-analysis.md`) the Windows `.exe` is only a driver/ICC installer, not a
flasher. The real control- and update-command surface therefore lives inside the
scaler firmware itself (serial/UART ISP + USB service path), analysed in
`docs/firmware-code.md` and `docs/update-protocol.md`.

## Tool: `tools/ddc_probe`

```
clang -fobjc-arc -fmodules -o tools/ddc_probe tools/ddc_probe.m \
      -framework Foundation -framework IOKit -framework CoreGraphics

tools/ddc_probe rd 50 00 128     # raw I2C read: EDID
tools/ddc_probe rd 37 00 12      # raw I2C read: DDC/CI idle state
tools/ddc_probe get 10           # DDC/CI Get VCP Feature 0x10 (luminance)
tools/ddc_probe scan             # read every VCP code 0x00..0xFF
tools/ddc_probe caps             # dump DDC/CI capability string
DDC_CHIP=b7 tools/ddc_probe get 10   # route via MCDP29xx chip address 0xB7
```

`get`/`scan`/`caps` issue only DDC/CI *Get*/*Capabilities* (read) transactions.
The tool has **no** Set-VCP path, so it cannot mutate monitor state.
