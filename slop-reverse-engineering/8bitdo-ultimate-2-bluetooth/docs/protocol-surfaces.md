# Protocol Surface Inventory

This inventory distinguishes surfaces demonstrated by descriptors/client code
from functionality that remains hidden by protected firmware. It is exhaustive
for the observed 80ND USB descriptors, updater network calls, and updater code;
it is not an exhaustive map of decrypted firmware entry points.

## Physical Transports

| Surface | Evidence | Functionality |
|---|---|---|
| Controller USB HID gamepad | `2dc8:600f`, usage `0001:0005` | gamepad input and vendor update traffic on report `0x81` |
| Adapter USB HID keyboard | `2dc8:310b`, usage `0001:0006` | keyboard emulation |
| Adapter consumer control | `2dc8:310b`, usage `000c:0001` | consumer/media controls |
| Adapter mouse/pointer | `2dc8:310b`, usages `0001:0002` and `0001:0001` | pointer emulation |
| Adapter vendor interface | `2dc8:310b`, usages `ff7a:0001` and `ff7a:0002` | command/output and response/input collections |
| Adapter alternate vendor filter | web client accepts `ff7b:0001` | supported client path, not exposed by attached adapter state |
| Generic USB bootloader | `2dc8:05c4`, `2dc8:3208` | update/recovery transport selected by internal-ID query |
| Bluetooth | product/API and release behavior | gamepad, motion, wake, mobile configuration; wire protocol not recoverable here |
| 2.4 GHz radio | controller/adapter product behavior | gamepad link; radio protocol not recoverable here |

The complete enumerated USB collection list is saved in
`captures/hidapi-collections.txt`. No Bluetooth or radio interception was
performed.

Decrypted adapter data additionally contains Nintendo Pro Controller, Xbox
Bluetooth Gamepad, Sony-style Wireless Controller, and XUSB personalities,
alongside runtime `0x310b` and internal/update `0x6011` USB descriptors.

## Firmware Update Commands

The custom 80ND command family includes identity/version query, flash CRC read,
erase, encrypted/opaque write, component initialization, firmware metadata
save, reset, and runtime-to-boot transition. Exact packet fields and command
numbers are in [update-protocol.md](update-protocol.md).

The updater package additionally contains Microsoft CFU and legacy Realtek DFU
engines for other products. They are enumerated separately in
[bundled-update-protocols.md](bundled-update-protocols.md).

## Network Surface

| Endpoint | Method | Purpose |
|---|---|---|
| `/client/productlist` | POST | web-supported product list |
| `/client/productquery` | POST | product details, receiver relation, recovery instructions |
| `/client/firmware/select` | POST | release catalog |
| direct `fileURL` | GET | firmware bytes |
| `/client/firmware/download` | POST | download telemetry |
| `/client/firmware/activity` | POST | macOS activity telemetry |
| `/client/firmware/checkversion` | POST | macOS device update availability |
| `/client/soft/checkversion` | POST | Windows application update availability |
| Sparkle appcast | GET | signed macOS application update |

See [network-api.md](network-api.md) for schemas and locale/test hosts.

## Product Functionality Evidenced By Releases And UI

The official 80ND UI and release records expose:

- USB, Bluetooth, and 2.4 GHz gamepad operation.
- Nintendo/Switch button layout and Switch/Switch 2 compatibility.
- TMR joysticks, configurable dead zones, and calibration.
- Switchable linear/non-linear triggers.
- Motion controls and S-mode motion tuning.
- Eccentric rotating vibration motors and vibration configuration.
- Button remapping, back button, fast bumpers, turbo, and macros.
- RGB fire-ring configuration.
- Profiles and a profile-button-activated mobile-app connection mode.
- amiibo interaction in S mode.
- Switch 2 shake-to-wake.
- Controller and receiver firmware update/recovery.
- Adapter keyboard, consumer-control, mouse, and pointer HID emulation.

These are functional surfaces, not proof of specific on-device implementation
details. Protected payloads prevent static enumeration of their dispatch tables
or hidden command handlers.

## Bounded Negative Findings

No exposed descriptor, network endpoint, updater command, or plaintext firmware
metadata identifies a UART shell, JTAG/SWD service, factory-test protocol,
remote admin service, pairing backdoor, or signature bypass. The protected code
means those negative findings are bounded to visible surfaces and cannot prove
nonexistence.
