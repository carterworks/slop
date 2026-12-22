"""SHA-256 digests of Kraken segments as decoded by the ooz oracle (pyooz).

Each output line is
    <archive> <file hash> <segment ordinal in file> <size> <sha256 stored> <sha256 decoded>
with <archive> relative to archive/pc and "ERROR" as the decoded digest when ooz fails.
The Go tests in games/cyberpunk-2077/kraken read this format.

GBSP_CYBERPUNK_DIR names the install; for a Steam copy, tools/game/app.sh 1091500 prints it.
Point the Kraken tests' GBSP_KRAKEN_ORACLE_DIGESTS at the output, and keep it out of the repo,
since it is taken from the game's files.

A sample of a few archives, which the tests check in seconds:
    uv run --with pyooz python -I oracle_digests.py sample > <scratch>/digests.txt
Every Kraken segment of the named archives:
    uv run --with pyooz python -I oracle_digests.py all content/lang_en_text.archive ... > <scratch>/digests.txt
"""
import hashlib
import mmap
import os
import struct
import sys

import ooz

GAME = os.environ.get("GBSP_CYBERPUNK_DIR", "")

SAMPLE_ARCHIVES = [
    "content/lang_en_text.archive",
    "content/basegame_1_engine.archive",
    "content/basegame_3_nightcity.archive",
    "content/basegame_4_animation.archive",
    "content/basegame_4_appearance.archive",
    "content/basegame_4_gamedata.archive",
    "ep1/ep1_2_gamedata.archive",
    "ep1/lang_en_text.archive",
]
SAMPLE_PER_ARCHIVE = 50
SAMPLE_MAX_SIZE = 2 << 20


def kraken_segments(archive):
    """Returns the archive's bytes and (file hash, ordinal, size, offset, stored size) for each Kraken segment."""
    with open(os.path.join(GAME, "archive", "pc", archive), "rb") as f:
        m = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
    index, = struct.unpack_from("<Q", m, 8)
    nfiles, nsegs = struct.unpack_from("<II", m, index + 16)
    segs = [struct.unpack_from("<QII", m, index + 28 + nfiles * 56 + i * 16) for i in range(nsegs)]
    files = sorted(struct.unpack_from("<Q12xII", m, index + 28 + i * 56) for i in range(nfiles))
    return m, [(h, ordinal, size, offset, stored_size)
               for h, first, end in files
               for ordinal, (offset, stored_size, size) in enumerate(segs[first:end])
               if stored_size != size]


def line(archive, m, h, ordinal, size, offset, stored_size):
    stored = m[offset:offset + stored_size]
    try:
        assert stored[:4] == b"KARK" and struct.unpack_from("<I", stored, 4)[0] == size
        decoded = hashlib.sha256(ooz.decompress(stored[8:], size)).hexdigest()
    except Exception:
        decoded = "ERROR"
    return f"{archive} {h:#018x} {ordinal} {size} {hashlib.sha256(stored).hexdigest()} {decoded}"


def sample():
    for archive in SAMPLE_ARCHIVES:
        m, segments = kraken_segments(archive)
        segments = [s for s in segments if s[2] <= SAMPLE_MAX_SIZE]
        stride = max(1, len(segments) // SAMPLE_PER_ARCHIVE)
        for s in segments[::stride][:SAMPLE_PER_ARCHIVE]:
            print(line(archive, m, *s))


def main():
    if not GAME:
        sys.exit(__doc__)
    if sys.argv[1:2] == ["sample"]:
        sample()
    elif sys.argv[1:2] == ["all"] and len(sys.argv) > 2:
        for archive in sys.argv[2:]:
            m, segments = kraken_segments(archive)
            for s in segments:
                print(line(archive, m, *s))
    else:
        sys.exit(__doc__)


main()
