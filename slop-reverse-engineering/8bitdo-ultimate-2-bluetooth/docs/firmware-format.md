# 80ND Firmware Format

## Container

All observed 80ND files are concatenations of records with no file-level
header, magic, directory, footer, or data outside declared payloads:

```c
struct FirmwareHeader {
    uint32_t version_le;       // low 16: version hundredths, high 16: beta
    uint32_t destination_le;   // updater destination/address selector
    uint32_t payload_size_le;
    uint32_t product_id_le;    // internal component ID
    uint32_t reserved1_le;
    uint32_t revision_le;
    uint32_t reserved2_le;
}; // 28 bytes

struct FirmwareRecord {
    FirmwareHeader header;
    uint8_t payload[header.payload_size_le];
};

file := FirmwareRecord+
```

The size field is proven: advancing by `28 + payload_size` finds the next valid
header or exact EOF for every image. The updater parses these same seven
little-endian words and computes its second-header offset as `28 + first size`.

## Controller Images

The controller has two records. Record 0 is unchanged between releases.

| Release | Record | Header offset | Payload range | Version word | Destination | Size | Component |
|---|---:|---:|---|---:|---:|---:|---:|
| 1.04 | 0 | `0x0000` | `0x001c..0x221c` | `2` | `0x40004000` | `0x2200` | `0x6010` |
| 1.04 | 1 | `0x221c` | `0x2238..0x22238` | `104` | `0x01018000` | `0x20000` | `0x600f` |
| 2.00 | 0 | `0x0000` | `0x001c..0x221c` | `2` | `0x40004000` | `0x2200` | `0x6010` |
| 2.00 | 1 | `0x221c` | `0x2238..0x22c38` | `200` | `0x01018000` | `0x20a00` | `0x600f` |
| 2.01 beta 3 | 0 | `0x0000` | `0x001c..0x221c` | `2` | `0x40004000` | `0x2200` | `0x6010` |
| 2.01 beta 3 | 1 | `0x221c` | `0x2238..0x22c38` | `0x000300c9` | `0x01018000` | `0x20a00` | `0x600f` |

Version 2.00 adds five 512-byte pages to component `0x600f`. The secondary
component `0x6010` payload has SHA-256
`d44ee6ae5fbd5263d0541bc4fd0c501e8f5f54d1297c52fa7611a706f2b1385c`
in all three files.

Beta 3 proves the version encoding: low word `0x00c9` is 201 or version 2.01,
while high word `0x0003` is the beta number. Its secondary component remains
identical to 1.04/2.00; its main component has the same length as 2.00 but only
5,199 equal same-position bytes out of 133,632 protected bytes.

The web updater establishes that both address-like words are operational update
destinations: it treats `0x01018000` specially for the main image and writes
component `0x6010` to `0x40004000` after component initialization.

## Adapter Image

The adapter has one record:

| Version | Header | Payload | Version | Destination | Size | Component |
|---|---:|---|---:|---:|---:|---:|
| 1.03 | `0x0000..0x001c` | `0x001c..0x4001c` | `103` | `0x00003000` | `0x40000` | `0x6011` |

All remaining header words are zero. File length is exactly `28 + 0x40000`.

The inner 256 KiB payload maps coherently as follows when `0x3000` is treated as
the target base:

| Payload range | File range | Candidate target | Contents |
|---|---|---|---|
| `0x00000..0x00020` | `0x0001c..0x0003c` | `0x03000..0x03020` | plaintext inner metadata |
| `0x00020..0x03d14` | `0x0003c..0x03d30` | `0x03020..0x06d14` | protected boot/update body |
| `0x03d14..0x03d54` | `0x03d30..0x03d70` | `0x06d14..0x06d54` | plaintext boot configuration |
| `0x03d54..0x04000` | `0x03d70..0x0401c` | `0x06d54..0x07000` | erased `0xff` |
| `0x04000..0x3fb64` | `0x0401c..0x3fb80` | `0x07000..0x42b64` | protected application |
| `0x3fb64..0x40000` | `0x3fb80..0x4001c` | `0x42b64..0x43000` | erased `0xff` |

The inner header contains ASCII `240K` at file `0x20`, matching the application
slot capacity `0x3c000`; probable build time `0x67a431f0` at `0x24`; and token
`9BBDA9E9306A0F4A` at `0x2c`. Straight repeating XOR and AES-ECB/CBC attempts
using that token do not reveal plaintext.

The boot footer at file `0x3d30` contains:

```text
PI  2_3_0_0  RESET  PB01_08_0  UPDATE_JUMP  PSRAM  VLVD
```

These fields are a standard JieLi JLFSv2 image. The embedded configuration
decodes chipkey `0x2f1b`; `cfg_tool.bin` identifies BR23/AC695X and pi32v2. See
[decrypted-firmware.md](decrypted-firmware.md) for the complete cipher, extracted
layout, disassembly, and custom-image workflow.

## Payload Encoding

The controller payloads and most occupied adapter regions appear encrypted or
strongly obfuscated:

| Payload | Entropy (bits/byte) |
|---|---:|
| Controller component `0x6010` | `7.98107945` |
| Controller 1.04 component `0x600f` | `7.99869686` |
| Controller 2.00 component `0x600f` | `7.99872833` |

Standard compression expands the data. `file` and Binwalk identify no nested
format. There is no plausible Cortex-M vector table, architecture signature,
meaningful ASCII/UTF-16 string set, or repeated aligned block structure.

The two main-controller payloads share some exact early ciphertext ranges but
are otherwise random-different. Exact ranges reappear after differences, ruling
out one uninterrupted CBC chain. The pattern is consistent with deterministic
chunk encryption or a reused position-dependent keystream, but does not identify
AES-CTR, ChaCha, XOR, or a proprietary transform.

The stored controller bytes alone do not expose an ISA. FCC internal photographs
independently identify its MCU as YiChip `YC3121-L`; its documented flash map
corroborates destination `0x01018000`. The adapter image independently identifies
its own platform as JieLi BR23/AC695X pi32v2.

## Flashed Representation

Read-only command `0x00c3` was used to compute device CRC-16/MODBUS values for
all 32 active 4 KiB pages of the attached controller's installed 1.04 main
component. Every page matched the corresponding protected bytes from the
downloaded 1.04 `.dat` file. The complete comparison is in
`captures/controller-flash-crc-1.04.txt`.

This proves the updater flashes the protected blob verbatim. Neither the host
nor the update transport converts it to plaintext. Decryption/scrambling must
therefore be handled during execution by on-chip hardware/ROM or by protected
firmware code.

Read-only command `0x0005` returned genuine erased data for logical address 0,
declared address `0x01018000`, and metadata address `0x01017040`; each response
carried the correct CRC for sixteen `0xff` bytes. Runtime direct readback is
masked even though the page-CRC oracle sees active protected bytes. A CRC query
for secondary address `0x40004000` timed out without component initialization,
which was deliberately not attempted.

## Checksums And Signatures

The outer container has no checksum, digest, signature, key, certificate, or
authentication tag:

- All clear header fields are metadata and reserved zero words.
- No bytes remain after the declared payloads.
- Common CRC-8, CRC-16, CRC-32, Adler-32, additive checksums, MD5, and SHA
  variants do not match any structural field.
- No PEM marker, ASN.1 key/signature OID, certificate, or standard signed
  container is visible.

This proves only that the outer container is unauthenticated. A device-checked
MAC, signature, or digest may exist inside the opaque payload. Its existence and
coverage cannot be established without decryption or boot-ROM/bootloader code.

Use the independent parser with:

```sh
uv run eightbitdo-80nd inspect firmware/80nd/2.00/9f6028ffdc529bf958fedea0dc133bf2.dat --json
uv run eightbitdo-80nd inspect firmware/80nd-adapter/1.03/04e498a9-f9e7-4ad5-b9bd-4fcafe091b3c.dat --json
```
