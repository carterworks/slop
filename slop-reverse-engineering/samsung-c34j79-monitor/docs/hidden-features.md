# Hidden / debug / service functionality

All items below are verified from firmware strings; the exact key combination to
enter the factory menu is derived in `docs/firmware-code.md`.

## Internal identity

- **Project name: `MGA`** (Service menu "Project Name : MGA"; also an `MGA OnOff`
  toggle and `MGA` color-block controls).
- Panel/vendor tag **`SDC 34`** (Samsung Display Co., 34-inch) next to the version
  banner `m-J7934CGAA-1007.4` and a `TABLEID002` lookup-table id (0xD4FCE).
- Firmware build date **Dec 27 2019**; uses a "ColorEngine" math library
  (`Matrix.c`, `DCR.c`, `BF.c` v3.0.00) — the picture/color pipeline.

## Service Function menu (factory menu)

Title string **"Service Function"** (0xB49C6). It carries a dedicated language set
(English / Korean / Chinese / Japanese) separate from the user OSD. Fields found:

| Field | Meaning |
|---|---|
| `Version :` | firmware version |
| `Scaler-MCU :` | scaler/MCU build id |
| `Panel Info :` | panel identification |
| `Panel Ch. No. :` | panel channel / timing set |
| `Checksum :` | the 16-bit image checksum (0x1CB6) |
| `Monitor On Time :`, `On Time :`, `Cycle :` | power-on hour meters / refresh cycles |
| `FlashEraseTimes :` | SPI-flash erase / update counter (wear) |
| `PixelShift` | anti-burn-in pixel-shift toggle |
| `HotPlug Time :`, `HDCP HotPlug :`, `Auto Auto :` | HPD / HDCP service timing |
| `DisplayPort EQ :`, `HDMI EQ :` | link receiver equalizer taps (signal-integrity tuning) |
| `Country :` | region setting |
| `R-Gain1..10 / G-Gain / B-Gain` | per-preset white-balance gains |
| `Red/Green/Blue Gain`, `MGA OnOff` | color-engine service controls |
| `Store Mode` | retail demo mode |
| `MagicTune` | hook for Samsung's MagicTune/Natural Color calibration app |
| `Power Off`, `TEST GOOD` | service actions / pass indicator |

These expose usage telemetry, wear counters, link-EQ tuning, region/model identity,
and full white-balance calibration — i.e. the manufacturing/repair surface.

## Factory color calibration

Strings for a colorimeter-driven calibration pipeline: **"Grayscale Calibration"**,
"Calibration Report", "Measurement Result / Conditions / Mode", "Specification 2.2/10%",
and **"Measurement Device: CA-310"** (Konica-Minolta CA-310 colorimeter). This is the
factory/pro calibration path feeding the R/G/B-Gain tables above.

## Self-Diagnosis (user-accessible)

An on-device **Self-Diagnosis** test: shows a test screen for ~5 s, asks whether the
same defect appears, then reports **model code** and **software version**, with guidance
to contact Samsung support. Useful for reading the running version without a PC.

## Other notable modes / surfaces

- **Store/Demo mode** (`Store Mode`) — retail showroom behavior.
- **PIP/PBP**, **KVM**, and **Thunderbolt3/USB-C** control blocks (this is a TB3 dock
  monitor with a USB hub — the update-source USB port).
- USB host debug logging (`USBSTS %08lX`, "HC SendPort TERM …") — verbose UART/log
  strings left in the release build, handy for dynamic tracing on a service jig.

## How to reach the factory menu

Static analysis pinned down the *structure* but not the exact key sequence
(`docs/firmware-code.md` §1, cross-validated here):

- `Service Function` is **index 9** in the OSD string-pointer table at file `0xB4C50`,
  sitting immediately after the four visible languages `English/Korean/Chinese/Japanese`
  (indices 5–8). This is the classic Samsung **"hidden 5th language"** layout: the
  Setup → Language list is walked with an extended count so selecting the invisible
  entry past the four languages drops into the factory menu instead of changing the
  OSD language.
- The renderer that walks this table lives in another bank via cross-bank indirection
  that the static pass did not resolve (no direct `MOV DPTR,#0x4C50` exists anywhere in
  the image), so the **exact joystick/button combination and press count could not be
  recovered from the firmware** and is not asserted here.

Entering it is **local-only** — no remote or DDC/CI trigger was observed. On this
monitor family the combo is typically driven from the rear joystick (often from
standby / just after power-on); the specific sequence for this unit is not established
by this analysis. The menu contents above are verified from the firmware regardless of
how it is opened.
