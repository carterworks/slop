# Device Protocol

## Live Identity

The attached device is a Logitech HD Webcam C615 with USB identity
`046d:082c`, serial `80EC2840`, USB release `0x0011`, and USB 2.0 support.
Independent GET-only paths agree on the embedded versions:

| Field | Raw value |
| --- | --- |
| Firmware | `7.0.1208` |
| Firmware CRC | `0x355e` |
| EEPROM | `2.52` |

`captures/usb-descriptors.json` is the complete PyUSB descriptor inventory.
`captures/vendor-framework-probe.txt` records the version queries through
Logitech's own macOS framework.

## USB Surfaces

The one configuration draws up to 500 mA and exposes four interfaces:

| Interface | Class/subclass | Function |
| ---: | --- | --- |
| 0 | Audio / Audio Control | Microphone topology |
| 1 | Audio / Audio Streaming | Isochronous microphone input |
| 2 | Video / Video Control | UVC controls and Logitech extension units |
| 3 | Video / Video Streaming | Isochronous camera stream |

Interface 2 has an interrupt endpoint and four extension units:

| Unit | GUID | Control bitmap | Enabled selectors |
| ---: | --- | --- | --- |
| 5 | `e48e6769-0f41-db40-a850-7420d7d8240e` | `3f03` | 1-6, 9-10 |
| 6 | `a94c5d1f-11de-8744-840d-50933c8ec8d1` | `ffff03` | 1-18 |
| 7 | `1502e449-34f4-fe47-b158-0e885023e51b` | `ff01` | 1-9 |
| 8 | `212de5ff-3080-2c4e-82d9-f587d00540bd` | `0003` | 9-10 |

The semantics of every selector are not yet complete. Unit 5 selectors 1 and
2 are confirmed below; the other selector ranges remain explicit analysis
targets.

## Firmware Information XU

Camera Settings calls `VCI_Get_Property` against unit GUID
`e48e6769-0f41-db40-a850-7420d7d8240e`. Its code also tries legacy/fallback
GUID `82066163-7050-ab49-b8cc-b3855e8d221e`, which is not present in this C615's
descriptor set.

The equivalent USB request is a UVC class-specific interface `GET_CUR`:

| Field | Value |
| --- | --- |
| `bmRequestType` | `0xa1` (device-to-host, class, interface) |
| `bRequest` | `0x81` (`GET_CUR`) |
| `wValue` | control selector in the high byte |
| `wIndex` | extension-unit ID in the high byte, interface number in the low byte |

Selector 1 returns four bytes. Camera Settings formats them as:

```text
major = response[1]
minor = response[0]
build = little_endian_u16(response[2:4])
```

Selector 2 returns the firmware CRC as a little-endian 16-bit integer. The
independent Python implementation is in `src/logitech_c615/device.py`.
Apple's UVC driver owns the interface on macOS and denies direct libusb access,
so the same GET requests were cross-checked through the vendor framework.

## Update Engine Surfaces

The extracted newer update engine implements several transport families:

- Video firmware and EEPROM over UVC extension-unit controls.
- Audio firmware over HID application/DFU reports, with erase, download,
  verify, and reboot phases.
- Codec, MCU2, BLE, and Miracast update tasks for composite conference
  products.
- Motorola S-record parsing for at least one EEPROM path.

The native video update state machine exposes initiation, image transfer,
finalization, status polling, image verification, and reboot stages. Those
stages are evidence for the shared Logitech update library, but C615
applicability has not been demonstrated because no C615 image or updater was
available and `0x082c` is absent from the newer silent-DFU package map.
