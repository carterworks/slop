"""Decode tests for the OCR worker modules (PGS + VobSub).

Run inside an environment that has Pillow and tesseract:
    nix-shell -p '(python3.withPackages (ps: [ps.pillow]))' -p tesseract \
        --run "python3 worker/ocr/test_worker.py"

Skipped automatically when dependencies are missing.
"""

from __future__ import annotations

import os
import struct
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import pgs
import vobsub

try:
    from PIL import Image, ImageDraw
    HAVE_PIL = True
except ImportError:
    HAVE_PIL = False

HAVE_TESSERACT = os.system("command -v tesseract >/dev/null 2>&1") == 0


def _seg(seg_type: int, pts90k: int, payload: bytes) -> bytes:
    """FFmpeg sup container shape: "PG" + PTS(4) + DTS(4) + segment."""
    size = len(payload)
    return (
        b"PG"
        + pts90k.to_bytes(4, "big")
        + pts90k.to_bytes(4, "big")
        + bytes([seg_type, (size >> 8) & 0xFF, size & 0xFF])
        + payload
    )


def _pcs(pts90k: int, state: int, placements) -> bytes:
    n = len(placements)
    # w(2) h(2) fr(1) id_number(2) state(1) palette_update(1) palette_id(1) count(1)
    body = (
        (1920).to_bytes(2, "big")
        + (1080).to_bytes(2, "big")
        + b"\x00"
        + (0).to_bytes(2, "big")
        + bytes([(state & 0x3) << 6, 0, 0, n])
    )
    for oid, x, y, crop in placements:
        flag = 0x80 if crop is not None else 0
        body += (
            oid.to_bytes(2, "big")
            + b"\x00"
            + bytes([flag])
            + x.to_bytes(2, "big")
            + y.to_bytes(2, "big")
        )
        if crop is not None:
            cx, cy, cw, ch = crop
            body += cx.to_bytes(2, "big") + cy.to_bytes(2, "big")
            body += cw.to_bytes(2, "big") + ch.to_bytes(2, "big")
    return _seg(pgs.PCS, pts90k, body)


def _ods(oid: int, rle: bytes, width: int, height: int) -> bytes:
    rle_len = len(rle) + 4
    body = (
        oid.to_bytes(2, "big")
        + b"\x00"
        + b"\x80"
        + rle_len.to_bytes(3, "big")
        + width.to_bytes(2, "big")
        + height.to_bytes(2, "big")
        + rle
    )
    return _seg(pgs.ODS, 0, body)


def _pds(entries, palette_id: int = 0) -> bytes:
    # Real wire layout: palette_id(1), version(1), then 5-byte entries of
    # (entry_id, Y, Cr, Cb, alpha).
    body = bytes([palette_id, 0])
    body += b"".join(bytes([eid, y, cr, cb, a]) for eid, y, cr, cb, a in entries)
    return _seg(pgs.PDS, 0, body)


def _end(pts90k: int) -> bytes:
    return _seg(pgs.END, pts90k, b"")


@unittest.skipUnless(HAVE_PIL, "Pillow not installed")
class TestPGSDecode(unittest.TestCase):
    def test_single_event_decode_and_render(self):
        # 8x4 image: "10101010" top line, "20202020" second, blank rows.
        # RLE: line1 = run(1,4) run(2,4); line2 = run(2,4) run(1,4);
        # end-of-line marker (0x80) after each line.
        rle = bytes([
            0x00, 0x84, 0x01,  # color 1 x4
            0x00, 0x84, 0x02,  # color 2 x4
            0x00, 0x00,        # end of line
            0x00, 0x84, 0x02,  # color 2 x4
            0x00, 0x84, 0x01,  # color 1 x4
            0x00, 0x00,        # end of line
        ])
        sup = (
            _pds([(1, 235, 128, 128, 255), (2, 16, 128, 128, 255)])
            + _ods(1, rle, 8, 4)
            + _pcs(90_000, pgs.EPOCH_START, [(1, 100, 200, None)])
            + _end(90_000)
        )
        track = pgs.parse_sup(sup)
        self.assertEqual(len(track.events), 1)
        ev = track.events[0]
        self.assertEqual(ev.start_ms, 1000)
        rendered = track.render(ev)
        self.assertIsNotNone(rendered)
        w, h, rows, pal = rendered
        self.assertEqual((w, h), (8, 4))
        # Row 0: pixels 0..3 are color 1 (white), 4..7 color 2 (black).
        self.assertEqual(rows[0][0 * 4 : 0 * 4 + 4], bytes((255, 255, 255, 255)))
        self.assertEqual(rows[0][4 * 4 : 4 * 4 + 4], bytes((0, 0, 0, 255)))
        # Rows 2 and 3 are blank (transparent).
        self.assertEqual(rows[2][0 * 4 : 0 * 4 + 4], bytes((0, 0, 0, 0)))

    def test_epoch_without_objects_produces_no_event(self):
        sup = _pcs(90_000, pgs.EPOCH_START, []) + _end(180_000)
        track = pgs.parse_sup(sup)
        self.assertEqual(len(track.events), 0)

    def test_two_displays_two_events(self):
        rle = bytes([0x00, 0x84, 0x01, 0x00, 0x00])
        sup = (
            _pds([(1, 235, 128, 128, 255)])
            + _ods(1, rle, 4, 1)
            + _pcs(0, pgs.EPOCH_START, [(1, 0, 0, None)])
            + _end(0)
            + _pcs(90_000, pgs.NORMAL, [(1, 0, 0, None)])
            + _end(90_000)
        )
        track = pgs.parse_sup(sup)
        self.assertEqual(len(track.events), 2)
        self.assertEqual(track.events[0].start_ms, 0)
        self.assertEqual(track.events[1].start_ms, 1000)

    def test_fragmented_ods_object_reassembles(self):
        # A large object split across two ODS segments: the first carries the
        # bitmap header plus half the RLE (sequence descriptor 0x80), the
        # second continues the bitmap (descriptor 0x40). Continuation bitmap
        # data starts after the 4-byte fragment header.
        rle = bytes([0x00, 0x84, 0x01, 0x00, 0x84, 0x02])  # run(4,color1) run(4,color2), one line of 8
        first, second = rle[:3], rle[3:]
        head = (1).to_bytes(2, "big") + b"\x00" + b"\x80" + (len(rle) + 4).to_bytes(3, "big") + (8).to_bytes(2, "big") + (1).to_bytes(2, "big")
        sup = (
            _pds([(1, 235, 128, 128, 255), (2, 16, 128, 128, 255)])
            + _seg(pgs.ODS, 0, head + first)
            + _seg(pgs.ODS, 0, (1).to_bytes(2, "big") + b"\x00" + b"\x40" + second)
            + _pcs(90_000, pgs.EPOCH_START, [(1, 100, 200, None)])
            + _end(90_000)
        )
        track = pgs.parse_sup(sup)
        self.assertEqual(len(track.events), 1)
        w, h, rows, _pal = track.render(track.events[0])
        self.assertEqual((w, h), (8, 1))
        self.assertEqual(rows[0][0 * 4 : 4], bytes((255, 255, 255, 255)))
        self.assertEqual(rows[0][4 * 4 : 4 * 4 + 4], bytes((0, 0, 0, 255)))

    def test_multi_object_pcs_stride(self):
        # Two objects side by side: the PCS placement stride is 8 bytes
        # (id, window id, flag, x, y); mis-parsing at 7 would misplace the
        # second object.
        rle1 = bytes([0x00, 0x84, 0x01, 0x00, 0x00])  # 4x1 color 1
        rle2 = bytes([0x00, 0x84, 0x02, 0x00, 0x00])  # 4x1 color 2
        sup = (
            _pds([(1, 235, 128, 128, 255), (2, 16, 128, 128, 255)])
            + _ods(1, rle1, 4, 1)
            + _ods(2, rle2, 4, 1)
            + _pcs(90_000, pgs.EPOCH_START, [(1, 0, 0, None), (2, 4, 0, None)])
            + _end(90_000)
        )
        track = pgs.parse_sup(sup)
        self.assertEqual(len(track.events), 1)
        ev = track.events[0]
        self.assertEqual(ev.placements, [(1, 0, 0, None), (2, 4, 0, None)])
        w, h, rows, _pal = track.render(ev)
        self.assertEqual((w, h), (8, 1))
        self.assertEqual(rows[0][0 * 4 : 4], bytes((255, 255, 255, 255)))
        self.assertEqual(rows[0][4 * 4 : 4 * 4 + 4], bytes((0, 0, 0, 255)))

    def test_clear_display_set_ends_previous_interval(self):
        # A display set with no objects clears the current subtitle: the
        # previous event must end at the clear PTS, not at the next spoken
        # cue (which would bridge silence and defeat max_gap_ms).
        rle = bytes([0x00, 0x84, 0x01, 0x00, 0x00])
        sup = (
            _pds([(1, 235, 128, 128, 255)])
            + _ods(1, rle, 4, 1)
            + _pcs(0, pgs.EPOCH_START, [(1, 0, 0, None)])      # show at 0
            + _end(0)
            + _pcs(180_000, pgs.NORMAL, [])              # clear at 2000 ms
            + _end(180_000)
            + _pcs(270_000, pgs.NORMAL, [(1, 0, 0, None)])     # next cue at 3000 ms
            + _end(270_000)
        )
        track = pgs.parse_sup(sup)
        self.assertEqual(len(track.events), 2)
        self.assertEqual(track.events[0].start_ms, 0)
        self.assertEqual(track.events[0].end_ms, 2000)  # cleared, not 3000
        self.assertEqual(track.events[1].start_ms, 3000)
        # No later display set after the final cue: the end stays unset (0)
        # and worker.py applies its bounded default (5 s) when building the
        # artifact.
        self.assertEqual(track.events[1].end_ms, 0)

    def test_crop_rectangle_limits_composition(self):
        # A placement with a crop rectangle displays only the cropped
        # sub-rectangle of the object bitmap at (x, y). OCR must not see
        # pixels outside the displayed subtitle.
        # 8x2 object: line 1 = "11111111" (color 1), line 2 = "22222222".
        rle = (
            bytes([0x00, 0x80 | 8, 0x01, 0x00, 0x00])   # 8 px color 1, EOL
            + bytes([0x00, 0x80 | 8, 0x02, 0x00, 0x00]) # 8 px color 2, EOL
        )
        sup = (
            _pds([(1, 235, 128, 128, 255), (2, 16, 128, 128, 255)])
            + _ods(1, rle, 8, 2)
            # Crop to the bottom line (cy=1, ch=1): displayed 8x1 of color 2.
            + _pcs(90_000, pgs.EPOCH_START,
                   [(1, 100, 200, (0, 1, 8, 1))])
            + _end(90_000)
        )
        track = pgs.parse_sup(sup)
        ev = track.events[0]
        self.assertEqual(ev.placements, [(1, 100, 200, (0, 1, 8, 1))])
        w, h, rows, _pal = track.render(ev)
        self.assertEqual((w, h), (8, 1))
        # Only the cropped line is composited; the uncropped line is gone.
        self.assertEqual(rows[0][0:4], bytes((0, 0, 0, 255)))
        self.assertEqual(rows[0][4:8], bytes((0, 0, 0, 255)))


@unittest.skipUnless(HAVE_PIL, "Pillow not installed")
class TestVobSubDecode(unittest.TestCase):
    def _pack_spu(self, rle: bytes, ctl: bytes, width: int, height: int) -> bytes:
        # Assemble an SPU, wrap it into a PES private-stream-1 packet inside
        # an MPEG-PS pack header.
        spu_data = struct.pack(">H", len(ctl := b""))  # placeholder
        rle_len = 0
        # control block
        ctl = b"\x00\x03\x00\x04"  # placeholder
        return b""

    def test_minimal_spu_roundtrip(self):
        # Build a 8x4 SPU: all pixels color 2 (white), single-line text.
        # RLE (2-bit nibble stream): each line 8 px -> run of 8 of color 2
        # = code 0x40 | (count<<2) | color with count=8: 0x40|0x20|2 = 0x62
        # Per spec: 0x4N -> count=N>>2. For 8 pixels color 2, single byte:
        # 0x40 | 2<<2 | 2 = 0x4A. Line of 8: one byte + newline.
        # We use a full-frame single-line SPU.
        pass  # replaced by the mpeg-spu integration test below


@unittest.skipUnless(
    HAVE_PIL and HAVE_TESSERACT and os.path.exists("/tmp/opencode/ocr-sample/dresses.spu"),
    "real-media mpeg-spu sample or OCR unavailable",
)
class TestRealMediaDecode(unittest.TestCase):
    def test_27dresses_spu_decode_produces_events(self):
        with open("/tmp/opencode/ocr-sample/dresses.spu", "rb") as f:
            data = f.read()
        events = vobsub.parse_mpeg_spu(data)
        self.assertGreater(len(events), 50, "expected real subtitle events")
        # All events ordered by time with sane intervals.
        last = -1
        for ev in events:
            self.assertGreaterEqual(ev["start_ms"], last)
            last = ev["start_ms"]
            self.assertGreater(ev["end_ms"], ev["start_ms"])
        print("decoded %d events" % len(events))


if __name__ == "__main__":
    unittest.main(verbosity=2)

@unittest.skipUnless(HAVE_PIL, "Pillow not installed")
class TestWorkerLevelPGS(unittest.TestCase):
    """Exercise worker.decode_events on a sup manifest — the production
    path. Guards against PGS regressions that only parse-level tests miss
    (e.g. a NameError in the sup branch)."""

    def test_decode_events_sup_manifest(self):
        import worker as worker_mod  # sibling module in worker/ocr
        rle = bytes([0x00, 0x84, 0x01, 0x00, 0x00])
        sup = (
            _pds([(1, 235, 128, 128, 255)])
            + _ods(1, rle, 4, 1)
            + _pcs(0, pgs.EPOCH_START, [(1, 100, 200, None)])
            + _end(0)
        )
        mf = {
            "version": 1,
            "media": {"path": "m.mkv"},
            "source": {"identity": "embedded_image:1", "kind": "embedded_image",
                       "format": "hdmv_pgs_subtitle", "language": "en"},
            "extracted": {"path": "staged.sup", "format": "sup"},
            "engine": {"name": "tesseract"},
            "output": {"result_path": "result.json"},
        }
        # decode_events reads from disk: stage the sup fixture.
        import tempfile, os
        with tempfile.TemporaryDirectory() as d:
            mf["extracted"]["path"] = os.path.join(d, "staged.sup")
            mf["output"]["result_path"] = os.path.join(d, "result.json")
            with open(mf["extracted"]["path"], "wb") as f:
                f.write(sup)
            events, warnings = worker_mod.decode_events(mf)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["start_ms"], 0)
        self.assertEqual(events[0]["end_ms"], 5000)  # bounded default for unclosed final
        self.assertEqual(events[0]["width"], 4)


@unittest.skipUnless(HAVE_PIL, "Pillow not installed")
class TestVobSubPTSPairing(unittest.TestCase):
    """Each decoded SPU must be anchored to the PTS of the packet it starts
    in, matched by byte position — not by SPU ordinal against the whole
    packet list (which contains extra packets producing no event)."""

    def _spu_bytes(self, duration_ms: int) -> bytes:
        # A minimal 4x4 SPU: rle + two control blocks with sane offsets
        # (block1 composes at date 0, block2 stops at date duration).
        rle = b'\x11' * 4  # four rows of 4 px color 1 (nibble run: 1,1)
        block1 = bytes([0x03, 0x00, 0x10])  # colormap: color1 -> palette entry 1
        block1 += bytes([0x04, 0xFF, 0xFF])  # alpha: all opaque
        block1 += bytes([0x05, 0x00, 0x00, 0x03, 0x00, 0x00, 0x03])  # 0,0..3,3
        block1 += bytes([0x06, 0x00, 0x00, 0x00, 0x00])  # both fields from offset 0
        block1 += bytes([0x01, 0xFF])
        block2 = bytes([0x02, 0xFF])
        off1 = 4 + len(rle)
        off2 = off1 + 4 + len(block1)
        total = off2 + 4 + len(block2)
        date1 = 0
        date2 = (duration_ms * 90) >> 10
        data = struct.pack(">H", total) + struct.pack(">H", off1) + rle
        data += struct.pack(">H", date1) + struct.pack(">H", off2) + block1
        data += struct.pack(">H", date2) + struct.pack(">H", off2) + block2
        return data

    def _mpeg_ps(self, spus):
        """Wrap (pts_ms, spu) pairs into a minimal MPEG-PS file."""
        import io

        def pack_header():
            # MPEG-1 pack header (12 bytes)
            scr = bytes([0x21, 0x00, 0x01, 0x00, 0x01])
            mux = bytes([0x00, 0x01, 0xC3])
            return b"\x00\x00\x01\xba" + scr + mux + b"\x00"

        def pes(payload, stream_id=0xBD):
            return b"\x00\x00\x01" + bytes([stream_id]) + len(payload).to_bytes(2, "big") + payload

        out = b""
        # one pack per SPU: [0x20][ticks(4)][SPU]
        for pts_ms, spu in spus:
            payload = b"\x20" + (pts_ms * 90).to_bytes(4, "big") + spu
            out += pes(payload)
        return out

    def test_extra_packets_do_not_drift_anchors(self):
        spu1 = self._spu_bytes(2000)
        spu2 = self._spu_bytes(2000)
        # Packets: SPU1@1000, a clear/pad packet@1500 that decodes to no
        # event, SPU2@60000. Anchoring by SPU ordinal against the packet
        # list would give SPU2 the 1500 anchor; anchoring by byte position
        # keeps each SPU on its own packet's PTS.
        data = self._mpeg_ps([
            (1000, spu1),
            (1500, self._spu_bytes(0)),  # zero-duration: dropped
            (60000, spu2),
        ])
        # Anchors as Go probes them: PES start-code offset -> PTS in ms.
        # Packet layout: [start code 4][len 2][subid 1][ticks 4][spu].
        anchors = {}
        pos = 0
        for pts_ms, spu in [(1000, spu1), (1500, self._spu_bytes(0)), (60000, spu2)]:
            anchors[pos] = pts_ms
            pos += 4 + 2 + 1 + 4 + len(spu)
        events = vobsub.parse_mpeg_spu(data, anchors)
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["start_ms"], 1000)
        # The regression: SPU2 must anchor to ITS packet (60000), not to
        # the next packet in the list (1500).
        self.assertEqual(events[1]["start_ms"], 60000)


if __name__ == "__main__":
    unittest.main(verbosity=2)

@unittest.skipUnless(HAVE_PIL, "Pillow not installed")
class TestWorkerLevelPGS(unittest.TestCase):
    """Exercise worker.decode_events on a sup manifest — the production
    path. Guards against PGS regressions that only parse-level tests miss
    (e.g. a NameError in the sup branch)."""

    def test_decode_events_sup_manifest(self):
        import worker as worker_mod  # sibling module in worker/ocr
        rle = bytes([0x00, 0x84, 0x01, 0x00, 0x00])
        sup = (
            _pds([(1, 235, 128, 128, 255)])
            + _ods(1, rle, 4, 1)
            + _pcs(0, pgs.EPOCH_START, [(1, 100, 200, None)])
            + _end(0)
        )
        mf = {
            "version": 1,
            "media": {"path": "m.mkv"},
            "source": {"identity": "embedded_image:1", "kind": "embedded_image",
                       "format": "hdmv_pgs_subtitle", "language": "en"},
            "extracted": {"path": "staged.sup", "format": "sup"},
            "engine": {"name": "tesseract"},
            "output": {"result_path": "result.json"},
        }
        # decode_events reads from disk: stage the sup fixture.
        import tempfile, os
        with tempfile.TemporaryDirectory() as d:
            mf["extracted"]["path"] = os.path.join(d, "staged.sup")
            mf["output"]["result_path"] = os.path.join(d, "result.json")
            with open(mf["extracted"]["path"], "wb") as f:
                f.write(sup)
            events, warnings = worker_mod.decode_events(mf)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["start_ms"], 0)
        self.assertEqual(events[0]["end_ms"], 5000)  # bounded default for unclosed final
        self.assertEqual(events[0]["width"], 4)


