# Security Properties

## Findings

| Property | Result | Confidence |
|---|---|---|
| Current catalog/download transport | HTTPS with ordinary Web PKI | Proven |
| Legacy catalog/download transport | Plain HTTP on port 8080 | Proven |
| Catalog `md5` meaning | MD5 of decimal file-size string, not content | Proven |
| Official web download verification | Byte length only; MD5 is ignored | Proven |
| Outer firmware checksum/signature | None | Proven for visible container |
| HID packet integrity | CRC-16/MODBUS over at most 46 data bytes | Proven |
| Controller page comparison | CRC-16/MODBUS | Proven |
| Adapter whole-image verification | None in host flow | Proven for host |
| Adapter confidentiality | Reversible JieLi SFC with embedded key `0x2f1b` | Proven |
| Adapter authenticity / secure boot | CRC-only JLFS and bootloader; no signature found | High confidence |
| Controller confidentiality | YiChip secure-flash transform, algorithm unresolved | High confidence |
| Controller authenticity / secure boot | YC3121-L supports RSA secure boot; 8BitDo policy unresolved | Unresolved |
| Host anti-rollback | None; older and local files are selectable | Proven |
| Device anti-rollback | Unknown; not destructively tested | Unresolved |

## Integrity Model

The current API's TLS protects transport only while the request remains on
`support.8bitdo.com`. The official client trusts any same-size body returned by
that origin. Its advertised `md5` cannot serve as a corruption check because it
is exactly MD5 of the decimal file length. An attacker who preserves or updates
the length can reproduce it without knowing any secret.

The update packet CRC protects against accidental corruption of each HID data
chunk. CRC-16 is linear and unkeyed; it provides no authenticity and an attacker
can recompute it after changing bytes. The controller's page CRC has the same
limitation. The adapter flow has no host-side read-back or whole-image check.

The clear 28-byte record headers are not covered by any visible outer checksum
or signature. In particular, there is no visible authentication of version,
destination, length, or component ID. The host validates length bounds and
component IDs but does not cryptographically authenticate them.

Runtime readout protection is present on the controller update interface.
Direct flash-read command `0x0005` returns `0xff` for tested main-image and
metadata addresses, while command `0x00c3` returns page CRCs that match all 32
pages of the downloaded protected 1.04 application. This blocks use of the
ordinary runtime updater as a plaintext or ciphertext readout oracle, but does
not prevent verification of a candidate blob page by page.

## Firmware Protection

Encryption or strong obfuscation is not authentication. Deterministic repeated
ciphertext and possible keystream reuse are visible between controller releases.
If the transform is a reused stream keystream, equal ciphertext reveals equal
plaintext and ciphertext XOR reveals plaintext XOR. The available controller
releases do not identify the YiChip algorithm or permit reliable decryption.

The adapter is fully solved. Its JieLi SFC transform uses embedded 16-bit key
`0x2f1b`, a CCITT-LFSR XOR stream restarted every 32 bytes, and address-derived
seeds. This provides obfuscation/confidentiality only. The key ships inside the
image, the transform is symmetric, and the utility can regenerate valid
ciphertext after changing `app.bin`.

## Signature Validation

No host code in the 80ND web flow verifies a public-key signature, certificate,
MAC, or whole-image hash. No such object is visible in the outer file.

For the controller, this is not proof that modified payloads boot. Its opaque
payload could contain an encrypted signed manifest, MAC, checksum, or signature
checked by a resident bootloader/ROM. A failed-signature status in the unrelated
Realtek CFU library does not prove that 80ND uses CFU or signature validation.

The decrypted adapter exposes `UPDATE_JUMP`, JLFS/BANKCB headers, and all nested
CRCs but no signature object, certificate, standard public-key OID, parseable
DER sequence, or verification manifest. The formerly unexplained token is the
JLFS PID, not a signature.

## Secure Boot

The adapter's decrypted JLFS image and bootloader expose only CRCs, checksums,
application-valid state, and reversible SFC protection. No asymmetric verifier
or signature material is present. A structurally valid modified image can be
repacked, although device acceptance has not been tested.

Changing one application bit and rebuilding changes only that ciphertext byte
plus eight bytes in the nested encrypted CRC/header fields. No signature or
trailer changes. The rebuilt image passes every known JLFS and application CRC.

The controller uses YiChip `YC3121-L`, whose documentation advertises RSA secure
boot and secure flash. No key, certificate, signed manifest, fuse policy, or
anti-rollback counter is visible in the distributed representation, so 8BitDo's
actual enablement and signing policy remain unknown. Establishing it requires at
least one of:

- Decryption of the stored payload.
- A readout of resident bootloader/ROM code through a hardware debug interface.
- Controlled mutation tests on sacrificial/recoverable hardware.
- Vendor documentation identifying the MCU and verified-boot configuration.

No controller mutation or hardware-debug access was performed here.

The public SDK references a 288-byte signing-information object. RSA-2048 plus a
SHA-256 digest is plausible given its size and the chip's capabilities, but the
layout, signed range, public key, padding, and enforcement fuse remain unknown.

## Downgrade And Local Firmware

The web UI lists all returned releases and marks only the newest as new. It does
not reject an older selection based on host policy. Holding Control while
activating Update opens a hidden local `.dat` file input. Local files have no
server metadata or MD5; the updater checks extension, parses the 28-byte header,
and checks component PID before entering the write flow.

Whether the device accepts lower versions or modified ciphertext is not known
without a mutating test. The host does not prevent either attempt.

## Application Update Security

The macOS app's own Sparkle update channel is separate from device firmware. It
uses HTTPS appcast
`https://support.8bitdo.com/upfiles/Ultimate-Software-V2/appcast.xml` and embeds
an EdDSA public key in `SUPublicEDKey`. This protects Sparkle application
updates; it provides no evidence of firmware signing.
