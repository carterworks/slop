# Controller Cipher Analysis

## Hardware And Storage

FCC internal photographs identify the 80ND controller MCU as YiChip
`YC3121-L`. Its documented flash starts at `0x01000000`, consistent with the
main component destination `0x01018000`. The attached controller's page-CRC
oracle matches all 32 pages of the downloaded 1.04 ciphertext, while byte reads
return `0xff`.

The payload is therefore flashed verbatim, direct runtime readout is masked,
and decryption occurs later through the YiChip execution/secure-flash path.

## Payload Inventory

| Release | Component | Size | SHA-256 | Entropy |
|---|---:|---:|---|---:|
| all | `0x6010` | `0x2200` | `d44ee6ae5fbd5263d0541bc4fd0c501e8f5f54d1297c52fa7611a706f2b1385c` | `7.981079450` |
| 1.04 | `0x600f` | `0x20000` | `19e581608c2bfdc3abf5a911276990396ac9af6d086a5cbf98044e27a1034a51` | `7.998696860` |
| 2.00 | `0x600f` | `0x20a00` | `e92b5f7d4eebef8a3fddaf363cc972064fd42d41c16bdeacddf7fccb2c981ea5` | `7.998728332` |
| 2.01 beta 3 | `0x600f` | `0x20a00` | `0137824634fcd98a0a2d47494862d7882732d1d385ba12cac8424ba5788d4f89` | `7.998381008` |

Version 2.x appends exactly `0xa00` bytes relative to 1.04. Component `0x6010`
is byte-identical in every release.

## Cross-Version Leakage

| Pair | Overlap | Equal bytes | Random expectation | XOR entropy |
|---|---:|---:|---:|---:|
| 1.04 / 2.00 | `0x20000` | 2,736 | 512 | `7.971944130` |
| 2.00 / 2.01b3 | `0x20a00` | 5,199 | 522 | `7.916684352` |
| 1.04 / 2.01b3 | `0x20000` | 2,668 | 512 | `7.973523269` |

The excess equality is concentrated in the first `0x2400` bytes. For 2.00
versus beta 3, this early region has 4,663 equal bytes out of 9,216 and XOR bit
distance `0.174791`; the remainder has random-like bit distance `0.499076`.

Long exact runs include:

```text
1.04 / 2.00:
  [0x0000,0x0018)  24 bytes
  [0x0400,0x0994)  1428 bytes
  [0x0a00,0x0a48)  72 bytes
  [0x0e00,0x0e2c)  44 bytes

2.00 / 2.01 beta 3:
  [0x0400,0x0994)  1428 bytes
  [0x0e00,0x0e80)  128 bytes
  [0x1e00,0x213c)  828 bytes
```

Cross-version XOR also contains exact 64-byte-periodic spans even though each
ciphertext has no corresponding autocorrelation peak. Under a reused positional
keystream, this is repeated plaintext-record structure surviving XOR:

```text
C_a XOR C_b = P_a XOR P_b
```

The first `0x1000` is the strongest crib-dragging target. The post-`0x2400`
region may be relinked, compressed, randomized, or independently keyed.

## Excluded Models

- One uninterrupted CBC/CFB or ciphertext-feedback chain: exact ciphertext
  resumes after changed regions.
- Ordinary ECB: no payload contains an internally duplicated aligned block,
  even at four-byte granularity.
- Secure block modes with normal avalanche: equality runs end at arbitrary
  two- and four-byte boundaries.
- Short periodic XOR: byte/bit autocorrelation is random-like for lags through
  65,536.
- JieLi ENC/SFC: exhaustive 16-bit key searches with continuous and
  32/64/512-byte reset modes produce random-like results.
- Component `0x6010` as cyclic keystream: all 8,704 rotations fail and it shares
  no four-byte substring with `0x600f`.

The best current model is deterministic address-dependent XOR/stream protection
implemented by YiChip secure flash, potentially with a separately transformed
or compressed application body.

## Confirmed Plaintext Prefix

Public NIIMBOT B1 firmware and the public YiChip/RT-Thread startup code provide a
genuine YC3121-L plaintext prefix:

```text
ciphertext  080a28b318d22b566442812dcbf74739e897ee4b74e0
plaintext   494800474948004700bf4948004700bf4848004700bf
mask        414228f4519a2b1164fdc865cbb04786a0dfee0c745f
```

The same protected prefix appears in at least nine 8BitDo YiChip product
families, proving a stable cross-product protection domain rather than a random
per-build IV. The exact bytes and provenance are retained in `known-prefix.txt`.

This permits XOR-equivalent patching only where both original plaintext and
mask are known. Twenty-two startup bytes are not enough for a useful custom
image.

## YiChip Hardware Path

Public YC3121 headers expose the secure-flash control plane:

```text
QAES_ADDRKEY  0x000f8820
QAES_CTRL     0x000f8824
QAES_RAND     0x000f8828...
QAES_KEY      0x000f8830...
QAES_DATA     0x000f8840...

QSPI XIP enable       bit 12
QSPI decrypt enable   bit 13
```

Mask ROM initializes protected OTP state and performs encrypted writes. Relevant
ROM entries include:

```text
init_otp             0x442d
read_otp             0x449d
qspi_flash_read      0x48f7
enc_write_flash      0x51f1
```

Plaintext NIIMBOT YC3121 firmware contains a wrapper that disables interrupts,
initializes OTP, calls ROM `0x51f1` with flash address/plaintext/length, then
restores QSPI state. The application never receives the encryption secret.

YiChip's public YC16xx successor uses AES-CBC to derive an eight-byte effective
key, then applies a weak address/block-index-dependent 32-byte bit transform.
One changed plaintext bit affects only one to four ciphertext bits. This closely
matches 80ND differential behavior, although obvious YC16xx keys/IVs do not
decode the YC3121 image.

## Recovery Requirements

A productive controller decryption path needs one of:

- YiChip's secure-flash packer/encryption algorithm and key configuration.
- A plaintext YC3121-L build paired with its programmed representation.
- A vendor ELF/map or unprotected manufacturing image.
- ROM UART/SWD access yielding plaintext or secure-flash state.
- A known 64-byte plaintext record in the early repeated region.

The most direct route is a legal YC3121 SDK pair containing both
`YC3121_Keil.hex` and its protected `flash.bin`, or a mask-ROM dump of
`0x00000000..0x00007fff`. ROM functions `0x442d` and `0x51f1` should reveal OTP
offsets, QAES setup, address-key derivation, and the exact 32-byte transform.

The SDK references 288-byte signing information. A plausible RSA-2048 plus
SHA-256 layout is not yet proven; lifecycle/OTP enforcement must be established
separately from encryption.

Blind generic-cipher searches are low value unless they incorporate YiChip's
address map and secure-flash design.

## Sources

- [YC3121-L datasheet](https://www.ycble.cn/apks/yc_file/YC3121-L%E8%8A%AF%E7%89%87%E6%95%B0%E6%8D%AE%E6%89%8B%E5%86%8CV1.1.pdf)
- [RT-Thread YC3121 BSP](https://github.com/RT-Thread/rt-thread/tree/master/bsp/yichip/yc3121-pos)
- [NIIMBOT YC3121 hardware notes](https://printers.niim.blue/hardware/mcu/)
- [NIIMBOT B1 firmware collection](https://fw.niim.blue/stable/B1/)
- [Public YiChip SDK review](http://47.102.118.39/reviews/r/4267/)
- [YiChip YC16xx SDK and packer](https://github.com/Yichip-Microelectronics/16xx)
