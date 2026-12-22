#!/usr/bin/env python3
"""fwtool — inspect / validate / repackage Samsung C34J79 (project MGA) firmware.

The C34J79 firmware image is a 1 MiB dump of the scaler's SPI NOR flash: an 8051
program split into 16 code banks of 64 KiB. The only integrity value the platform
uses is a 16-bit additive checksum of the whole image, encoded as "[XXXX]" in the
distributed file name (e.g. m-J7934CGAA-1007.4[1CB6].Bin). There is no signature,
hash, or secure-boot material (see docs/security.md).

This tool understands that container so you can verify a downloaded image, read its
version banner, pull individual banks, or repackage an edited image with a correct
checksum tag ready to copy onto a USB stick for the monitor's on-screen
"Software Update > Update via USB" flow (see docs/update-protocol.md).

Usage:
    fwtool.py info      <image.Bin>
    fwtool.py verify    <image.Bin> [expected_hex]   # default: tag from filename
    fwtool.py checksum  <image.Bin>
    fwtool.py tag       <image.Bin>                  # correct "[XXXX]" filename tag
    fwtool.py banner    <image.Bin>
    fwtool.py banks     <image.Bin>
    fwtool.py extract   <image.Bin> <bank 0-15> <out.bin>
    fwtool.py repackage <edited.Bin> <out_dir>       # writes correctly-tagged copy
"""
import sys, os, re, hashlib

BANK = 0x10000
DUALFW = b"DUALFW"
ACK_MARK = b"\x55\x55\xaa\xaa\x41\x43\x4b"   # 55 55 AA AA "ACK"


def load(path):
    d = open(path, "rb").read()
    if len(d) % BANK:
        print(f"warning: size 0x{len(d):X} is not a multiple of 64 KiB", file=sys.stderr)
    return d


def checksum16(d):
    """The platform's integrity value: sum of every byte, modulo 0x10000."""
    return sum(d) & 0xFFFF


def tag_from_name(path):
    m = re.search(r"\[([0-9A-Fa-f]{1,4})\]", os.path.basename(path))
    return int(m.group(1), 16) if m else None


def banner(d):
    """Return the embedded 'm-<model>-<version>' banner string, if present."""
    m = re.search(rb"m-[A-Za-z0-9]+-\d+\.\d+", d)
    return m.group().decode() if m else None


def bank_report(d):
    rows = []
    for i in range(0, len(d), BANK):
        b = d[i:i + BANK]
        rows.append((
            i // BANK, i,
            b[:3].hex(),
            b[0x100:0x106] == DUALFW,
            b[0x16:0x16 + len(ACK_MARK)] == ACK_MARK,
            100 * b.count(0xFF) / len(b),
        ))
    return rows


def cmd_info(path):
    d = load(path)
    cs = checksum16(d)
    tag = tag_from_name(path)
    print(f"file        : {path}")
    print(f"size        : 0x{len(d):X} ({len(d)} bytes, {len(d)//BANK} banks)")
    print(f"sha256      : {hashlib.sha256(d).hexdigest()}")
    print(f"checksum16  : 0x{cs:04X}  (sum of all bytes mod 0x10000)")
    if tag is not None:
        ok = "OK" if tag == cs else "MISMATCH"
        print(f"filename tag: 0x{tag:04X}  [{ok}]")
    else:
        print("filename tag: (none in filename)")
    bn = banner(d)
    print(f"version     : {bn if bn else '(banner not found)'}")
    dualfw = sum(1 for r in bank_report(d) if r[3])
    ackm = sum(1 for r in bank_report(d) if r[4])
    print(f"markers     : DUALFW magic in {dualfw}/{len(d)//BANK} banks, "
          f"55550AAAA-ACK in {ackm}/{len(d)//BANK} banks")


def cmd_verify(path, expected=None):
    d = load(path)
    cs = checksum16(d)
    exp = int(expected, 16) if expected else tag_from_name(path)
    if exp is None:
        print("no expected checksum (give one or use a [XXXX] filename)")
        return 2
    ok = cs == exp
    print(f"computed 0x{cs:04X}  expected 0x{exp:04X}  -> {'VALID' if ok else 'INVALID'}")
    return 0 if ok else 1


def cmd_banks(path):
    d = load(path)
    print("bank  offset    head    DUALFW  ACKmark  0xFF%")
    for n, off, head, du, ak, ff in bank_report(d):
        print(f"{n:>4}  0x{off:06X}  {head}  {'yes' if du else 'no ':>5}   "
              f"{'yes' if ak else 'no ':>5}   {ff:5.1f}")


def cmd_extract(path, bank, out):
    d = load(path)
    n = int(bank)
    if not 0 <= n < len(d) // BANK:
        print(f"bank must be 0..{len(d)//BANK - 1}")
        return 2
    open(out, "wb").write(d[n * BANK:(n + 1) * BANK])
    print(f"wrote bank {n} (0x{n*BANK:06X}-0x{(n+1)*BANK-1:06X}) -> {out}")


def cmd_repackage(path, out_dir):
    d = load(path)
    cs = checksum16(d)
    bn = banner(d)
    base = bn if bn else "m-UNKNOWN-0000.0"
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, f"{base}[{cs:04X}].Bin")
    open(out, "wb").write(d)
    print(f"checksum16 = 0x{cs:04X}")
    print(f"wrote correctly-tagged image -> {out}")


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    cmd, path = argv[1], argv[2]
    rest = argv[3:]
    if cmd == "info":
        return cmd_info(path)
    if cmd == "verify":
        return cmd_verify(path, rest[0] if rest else None)
    if cmd == "checksum":
        print(f"0x{checksum16(load(path)):04X}"); return 0
    if cmd == "tag":
        print(f"[{checksum16(load(path)):04X}]"); return 0
    if cmd == "banner":
        print(banner(load(path)) or "(not found)"); return 0
    if cmd == "banks":
        return cmd_banks(path)
    if cmd == "extract":
        return cmd_extract(path, rest[0], rest[1])
    if cmd == "repackage":
        return cmd_repackage(path, rest[0])
    print(f"unknown command: {cmd}\n{__doc__}")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
