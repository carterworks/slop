# Security properties of the firmware and update path

Scope: the 1 MiB scaler firmware `m-J7934CGAA-1007.4[1CB6].Bin` and the USB update
flow that installs it. Cross-validated by static analysis (`docs/firmware-*.md`) and
live probing (`docs/dynamic-analysis.md`).

## Integrity: one 16-bit additive checksum, nothing more

- The only integrity value is `sum(all bytes) & 0xFFFF`, encoded as `[1CB6]` in the
  file name and shown in the Service menu as **`Checksum :`**. Verified by
  `tools/fwtool.py` (computed 0x1CB6 == filename tag).
- This is not a CRC. It is linear and trivially forgeable: any tampered image can be
  brought back to the same 16-bit sum by adjusting two spare bytes. It detects
  accidental corruption only.

## Authenticity: none

Whole-image scans (`tools/*` + manual) found **no** cryptographic material:

| Looked for | Result |
|---|---|
| AES S-box (`63 7c 77 7b …`) | 0 hits |
| SHA-256 / SHA-1 init constants (`6a09e667`, `67452301`) | 0 hits |
| RSA / ECDSA / public-key / certificate blobs | none |
| Strings `SHA` `RSA` `AES` `sign` `cert` `key` `verify` | all are substrings of localized OSD words (e.g. `Installations​handbuch`, `Gyo​rsa​bb`, `Eingangs​sign​al`, `a cert​ain time`, `Sign​alkabel`) — no crypto |

There is **no signature verification and no secure boot**. The reset path
(`LJMP 0x0106`) was traced instruction-by-instruction (`docs/firmware-code.md` §4): it
does a **plaintext 6-byte `DUALFW` magic compare** (code `0x100` vs `0xEFF0`) plus a
1-byte GPIO-strap selector at `0xEFF6`, then clears RAM and jumps into code. No hash,
no public-key operation, and no secret/key comparison appears anywhere in the boot
path. Consequence: a correctly-checksummed image of the right model/version is accepted
and executed as-is. Firmware authenticity relies entirely on physical possession of a
USB stick and OSD access.

## Anti-rollback / model gating

- The update flow enforces a **model match** ("No valid update files found" for a
  wrong image) and a **version comparison with anti-downgrade** ("The device software
  version is newer than the update file"). This is inferred from OSD strings
  (**behavioral evidence**; the compare code was not located, `firmware-code.md` §3).
  Being a cleartext policy check, not a cryptographic one, it can be defeated by editing
  the version banner and re-tagging the checksum with `tools/fwtool.py`.

## Failsafe / availability

- **Dual-firmware (DUALFW) A/B scheme** with a boot-time slot/strap selector at
  `0xEFF0`/`0xEFF6`, so an interrupted flash can fall back to the good copy — this is
  a *reliability* feature, not a security control.
- **`FlashEraseTimes`** wear counter in the Service menu.

## Attack-surface summary

| Surface | Exposure | Notes |
|---|---|---|
| DDC/CI (I2C 0x37 over DP-AUX) | Reachable from host, but **inert** | Returns only Null Messages; no MCCS/VCP read/write observed (`docs/dynamic-analysis.md`). A vendor/service opcode set may still exist — not confirmed. |
| EDID (I2C 0x50) | Read works | Standard, read-only in normal operation. |
| USB host + FAT parser | Reachable by plugging in a stick | The FAT + update parser in C on an 8051 is the most interesting memory-safety surface; a malformed volume/file is untrusted input. Not fuzzed here. |
| USB update file | Accepted with checksum + model/version gate only | No authenticity — a forged same-model image runs. |
| UART ISP (serial ISR 0x389A, ACK block) | Physical board access | Factory programming path; strongest capability, lowest exposure. |
| Service/factory OSD menu | Local key combo | Exposes calibration, EQ, counters, store mode (`docs/hidden-features.md`). |

## Bottom line

The device trusts any firmware image that (a) is the right model, (b) is not a
downgrade, and (c) matches a 16-bit additive checksum. That is an **integrity-and-policy**
model with **no cryptographic authenticity and no secure boot**. The mitigating factors
are physical/OSD access requirements and the DUALFW failsafe, not cryptography.
