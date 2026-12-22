# Other Bundled Update Protocols

Ultimate Software V2 supports many products. Its Realtek libraries implement
two protocols unrelated to the 80ND command protocol. Their presence must not
be used as evidence that 80ND uses CFU, Realtek silicon, or CFU signature
validation.

## Microsoft Component Firmware Update

macOS `RTKCFU.framework` and Windows `RTKHIDKit.dll` implement Microsoft CFU
over HID.

### CFU Reports

Transaction/list-control offer payloads are 16 bytes:

| Offset | Size | Meaning |
|---:|---:|---|
| 0 | 2 | LE command: 0 start transaction, 1 start offer list, 2 end list |
| 2 | 1 | component, `0xff` for list control |
| 3 | 1 | token |
| 4 | 12 | reserved zero |

Firmware offers are also 16 bytes:

| Offset | Size | Meaning |
|---:|---:|---|
| 0 | 1 | segment number |
| 1 | 1 | flags: bit 0 immediate reset, bit 1 ignore version |
| 2 | 1 | component ID |
| 3 | 1 | token |
| 4 | 1 | version major |
| 5 | 2 | version minor, LE |
| 7 | 1 | version variant |
| 8 | 8 | vendor/compatibility metadata |

Content payloads contain:

| Offset | Size | Meaning |
|---:|---:|---|
| 0 | 1 | flags: `0x80` first, `0x40` last |
| 1 | 1 | data length |
| 2 | 2 | sequence, LE |
| 4 | 4 | destination, LE |
| 8 | variable | firmware bytes |

Content responses return sequence at offset 0 and status at offset 4. Status
families include not prepared, write/complete/verify failure, CRC failure,
signature failure, version failure, swap pending, invalid address, and no
accepted offer. These statuses are device responses. Neither host library
calculates or verifies a firmware signature.

The Windows wrapper stores content input as fixed 57-byte records:

```c
struct WindowsCfuContentRecord {
    uint32_t address_le;
    uint8_t length;
    uint8_t data[52];
};
```

The wrapper requires a separate exactly 16-byte offer file and permits up to 20
images. macOS instead accepts a 16-byte offer plus arbitrary linear content and
segments content according to the HID element's report capacity.

HID report IDs are discovered from descriptors at runtime; the usage numbers
must not be mistaken for report IDs. The macOS Realtek preset is VID:PID
`005d:223b`, usage page `ff0b`, collection usage `0104`, with role usages `0062`
version, `0061` content output, `0066` content response, `008e` offer output,
and `008a` offer response.

## Legacy Realtek DFU

Windows `dfu4.exe` is a separate, older Realtek HID updater. It uses usage page
`0x008c`, usage 1, 33-byte reports, output report ID `0xb2`, and input report ID
`0xb1`.

### Envelope

| Offset | Size | Meaning |
|---:|---:|---|
| 0 | 1 | report ID `0xb2` |
| 1 | 1 | device/model/protocol selector |
| 2 | 1 | command class plus `0x55` |
| 3 | 1 | sequence |
| 4 | 1 | payload length plus 2 |
| 5 | 1 | inverse of byte 4 |
| 6 | N | payload |
| 6+N | 2 | LE 16-bit sum of payload bytes |

Payload subcommands are:

| Value | Operation |
|---:|---|
| `0x60` | query firmware/model |
| `0x61` | query bootloader protocol/version |
| `0x62` | select protocol version |
| `0x63` | start update |
| `0x64` | write up to 16 firmware bytes |
| `0x65` | verify |
| `0x66` | complete/reboot |
| `0x67` | switch application to bootloader |

It supports `.jfw`, Intel HEX, and raw binaries. JFW starts with nibble-swapped
`jfw` and TLV metadata. Version 2 uses TLV `0xa4` for reflected CRC-32 with
polynomial `0xedb88320`, initial `0xffffffff`, and no final XOR. Raw/HEX images
may contain `ABabJDFW` followed by Realtek TLVs. Packet integrity is only an
additive 16-bit sum. No cryptographic verification code or public key was found.

### Retry And State Behavior

Protocol versions 1 and 2 are accepted. Bootloader transition polls for about
10 seconds. Transactions use roughly one-second I/O timeouts; writes retry up to
five times. The state machine queries app identity, waits for bootloader,
validates the model, negotiates protocol, starts, writes, verifies, and reboots.

## Artifact Hashes

| Artifact | SHA-256 |
|---|---|
| `RTKCFU.framework/Versions/A/RTKCFU` | `7b0db77607bdbda8928bace7385147b8ffe6c7f3f77eb11a3fd53c4b4a2305ca` |
| `RTKHIDKit.dll` | `06c8212430cfe91b50019c86c2ecea3ea4ef5bdc74995e693007bcc381ac25f9` |
| `dfu4.exe` | `8031f25174bf82e18611cdecadf8748c36f9c96c9127fc43e3190d56e31c10fb` |
