# 80ND HID Update Protocol

This protocol was recovered from the current web updater and cross-checked
against the desktop utility. It is not the Microsoft CFU protocol implemented
by the separately bundled Realtek framework.

## Device Surfaces

| Role | USB VID:PID | HID usage | Internal ID | Firmware type |
|---|---|---|---:|---:|
| Controller runtime | `2dc8:600f` | `0001:0005` | `0x600f` | 97 |
| Adapter runtime | `2dc8:310b` | `ff7a:0001` | `0x6011` | 98 |
| Adapter alternate collection | `2dc8:310b` | `ff7b:0001` | not used in observed flow | 98 |
| Generic bootloader | `2dc8:05c4` or `2dc8:3208` | whole device filter | queried at runtime | varies |

Runtime WebHID writes use report ID `0x81`; bootloader writes use report ID 0.
These report IDs are passed separately by WebHID. HIDAPI prepends the report ID
to the 63-byte payload.

The attached hardware was enumerated as controller `2dc8:600f` and adapter
`2dc8:310b`. Read-only command `0x0008` dynamically confirmed the controller's
internal ID as `0x600f`. The adapter did not answer `0x0008`, so the official
read-only fallback command `0x0100` was used and dynamically returned `0x6011`.
Both match their firmware headers and independent web/Windows mappings. Saved
outputs are in `captures/`. No update command was sent.

Command `0x0100` also reported controller version 1.04 beta 0 and adapter version
1.03 beta 0. Thus the attached controller is behind the available 2.00 release;
the adapter is at its only published/current release.

## Command Packet

Every command payload is 63 bytes:

| Offset | Size | Encoding | Meaning |
|---:|---:|---|---|
| `0x00` | 1 | byte | packet type, normally `5`; selected app requests use `4` |
| `0x01` | 2 | LE | command |
| `0x03` | 2 | LE | command parameter |
| `0x05` | 2 | LE | data length |
| `0x07` | 2 | LE | CRC-16 of data, or zero |
| `0x09` | 4 | LE | total operation length |
| `0x0d` | 4 | LE | flash/logical offset |
| `0x11` | up to 46 | bytes | command data |

CRC is CRC-16/MODBUS: polynomial `0xa001`, reflected, initial value `0xffff`,
no final XOR. Check vector `"123456789"` produces `0x4b37`.

The app response starts its status/echo pair at offset 1; the bootloader response
uses offset 2. A successful response has status `0` and echoes the request
command in the following little-endian word.

## Commands

| Command | Name | Parameters/data |
|---:|---|---|
| `0x0003` | Encrypted write flash | up to 46 bytes; total image size and destination offset in header |
| `0x0004` | Erase flash | total erase length and destination offset |
| `0x0007` | Reset | no response awaited |
| `0x0008` | Read internal product ID | returns 32-bit ID at app offset 17 or boot offset 18 |
| `0x000c` | Jump to bootloader | app packet type 4; no response awaited |
| `0x00c1` | Initialize component | controller secondary component uses parameter `0x8000` |
| `0x00c3` | Read page CRC | data is `{address, length, block_size}` as three LE words |
| `0x00c4` | Save firmware metadata | data is `{application_length, version}` as two LE words |
| `0x0100` | App device/version query | returns version/beta/internal PID |

The command name “Encrypted write flash” comes from the vendor client. The host
does not encrypt: it sends opaque payload bytes exactly as stored in `.dat`.

## Adapter Flow

1. Open runtime `2dc8:310b`, usage `ff7a:0001`, report ID `0x81`.
2. Query internal product ID and require `0x6011`.
3. Send command `0x000c` to enter bootloader, or ask the user to reconnect while
   holding Pair.
4. Wait for generic boot PID `0x05c4` or `0x3208`; report ID becomes 0.
5. Query the bootloader internal ID and require an exact match with firmware
   header `0x6011`.
6. Erase `0x40000` bytes at destination `0x3000`.
7. Send the payload in 46-byte command `0x0003` chunks. Every chunk has its own
   CRC-16/MODBUS; `total_length` remains `0x40000` and offset advances.
8. Send reset command `0x0007` without waiting for an acknowledgement.

No whole-image verify, save-metadata, signature command, or read-back comparison
appears in the adapter flow.

## Controller Flow

The controller remains in runtime mode and updates both components:

1. Open `2dc8:600f`, usage `0001:0005`, report ID `0x81`.
2. Query the internal product ID and require `0x600f`.
3. Process component `0x600f` first in logical 4 KiB pages. For each page, send
   command `0x00c3` and compare the returned CRC-16 with the local payload CRC.
4. For a mismatching page, erase only that page/range and write it in 46-byte
   chunks with per-packet CRC-16. Matching pages are skipped.
5. Send component initialization `0x00c1`, parameter `0x8000`, and wait one
   second.
6. Erase and write component `0x6010` at destination `0x40004000`.
7. Save the main component's `{length, version}` using command `0x00c4`.
8. Reset with command `0x0007`.

The clear main-header destination is `0x01018000`, but the app-mode controller
flow addresses main pages from logical offset zero. The secondary destination is
used directly.

## Independent Utility

Implementation is in `src/eightbitdo_80nd/hid_update.py`. Destructive commands
are separated from enumeration and require the exact flag
`--yes-i-understand-this-writes-firmware`. Header and connected-device internal
IDs must match before erase or write.

The protocol implementation is statically and unit tested, but intentionally
has not been exercised against either attached device in this session.
