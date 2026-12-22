"""VobSub (DVD subtitle) decoder.

Accepts the "mpeg-spu" shape the Go side stages: an MPEG-PS byte stream
whose private_stream_1 (0xBD) packets carry DVD Sub-Picture Units. Both
embedded `dvd_subtitle` extraction (`-f mpeg` output) and sidecar
`Movie.sub` (with `Movie.idx`) normalize to this shape on the Go side.

An SPU carries:
- a 2-byte total length and a control-sequence offset,
- interlaced RLE pixel data (2-bit or 4-bit indices into a 16-entry
  palette),
- control commands: display start delay (0x00), palette offsets (0x03),
  contrast/alpha (0x04), coordinates (0x05), field offsets (0x06), and
  forced-display (0x07 / 0x00).

The 16-color palette is fixed per stream (from the .idx "palette:" line on
real DVD rips); FFmpeg's mpeg-muxed output loses it, so the worker keeps
grayscale proxies: index→luminance maps built from the alpha and palette
offsets. Recognition quality therefore relies on the actual palette when
present, else on a default map that separates text (opaque, light) from
background (opaque, dark). See README OCR section for details.
"""

from __future__ import annotations

import struct
from typing import Dict, List, Optional, Tuple

MAX_SPU_BYTES = 1 << 20
MAX_EVENTS = 200_000
PACK_START = 0x000001BA
PES_START_MIN = 0x00000100


class VobSubError(Exception):
    """Raised when the stream cannot be parsed at all."""


# Default luminance ramp for palette indices when the real palette is
# unknown: outline (0/3) dark, fill (1/2) light. This yields readable
# white-on-dark text for the common white-text-with-border case.
DEFAULT_LUMA = (0, 255, 255, 0)  # indices 0..3 -> grayscale


def _pes_timestamp(header: bytes) -> Optional[int]:
    """Extract the 33-bit PTS from a PES header (bytes 0..9), in ms."""
    if len(header) < 10:
        return None
    if not (header[0] & 0x80):  # no PTS flag
        return None
    b = header
    pts = (
        ((b[0] >> 1) & 0x07) << 30
        | (b[1] << 22)
        | ((b[2] >> 1) << 15)
        | (b[3] << 7)
        | (b[4] >> 1)
    )
    return pts * 1000 // 90000


def _iter_pes(data: bytes):
    """Yield (stream_id, payload_after_pes_header, pts_ms or None, pos).

    pos is the byte offset of the PES start code in data — the same value
    ffprobe reports for the packet — so callers can anchor decoded units to
    ffprobe timestamps by position rather than by ordinal.
    """
    i = 0
    n = len(data)
    while i + 6 <= n:
        start = data.find(b"\x00\x00\x01", i)
        if start < 0 or start + 6 > n:
            return
        code = data[start + 3]
        pes_len = (data[start + 4] << 8) | data[start + 5]
        if code == 0xBA:
            # Pack header: MPEG-1 is 12 bytes (10 after sync); MPEG-2 is
            # 12 + stuffing. Detect by the SCR byte layout: MPEG-2 has
            # 0x40 set in the first SCR byte ('01xx xxxx'), MPEG-1 does
            # not ('001x xxxx').
            if start + 14 > n:
                return
            if data[start + 4] & 0x40:
                stuffing = data[start + 13] & 0x07
                i = start + 12 + stuffing
            else:
                i = start + 12
            continue
        if code == 0xBB:
            # system header
            i = start + 6 + pes_len
            continue
        if code < 0xBC:
            i = start + 3
            continue
        payload_at = start + 6
        end = payload_at + pes_len if pes_len > 0 else n
        if end > n:
            return
        if pes_len < 4:
            i = end
            continue
        # This FFmpeg-muxed MPEG-PS shape has no PES header: the payload
        # starts directly with the substream id followed by SPU data
        # (dvd muxer writes MPEG-1-style packets). A real PES header
        # (flags '10xx xxxx', header length, optional PTS) is also
        # accepted so other muxers keep working; distinguish by the
        # first byte.
        b0 = data[payload_at]
        if b0 & 0xC0 == 0x80:
            # Standard MPEG-2 PES header.
            if pes_len < 3:
                i = end
                continue
            hdr_flags = data[payload_at + 1]
            hdr_len = data[payload_at + 2]
            body_at = payload_at + 3 + hdr_len
            if body_at > end or hdr_len > 184:
                i = start + 3
                continue
            pts = None
            if hdr_flags & 0x80 and payload_at + 8 <= end:
                pts = _pes_timestamp(data[payload_at + 3 : payload_at + 8])
            # For private-stream-1 the body starts with the substream id;
            # yield it as the stream id so callers can filter subtitle
            # packets the same way for both header shapes.
            body = data[body_at:end]
            sid = body[0] if body else 0
            yield (sid, body[1:], pts, start)
        else:
            # Headerless payload (first byte is the substream id).
            yield (b0, data[payload_at + 1 : end], None, start)
        i = end


def _parse_spu(data: bytes, pts_ms: Optional[int]) -> Optional[dict]:
    """Decode one accumulated SPU packet group."""
    if len(data) < 4:
        return None
    total = (data[0] << 8) | data[1]
    if total == 0 or total > len(data) or total > MAX_SPU_BYTES:
        return None
    data = data[:total]
    if len(data) < 4:
        return None
    first_ctl = (data[2] << 8) | data[3]
    if first_ctl < 4 or first_ctl >= total:
        return None
    spu = {
        "width": 0,
        "height": 0,
        "rle": data[4:first_ctl] if first_ctl > 4 else b"",
        "palette": [0] * 16,  # palette offsets 0..3 -> expanded to 16
        "alpha": [0] * 16,
        "forced": False,
        "fields": None,
        "start_ms": pts_ms or 0,
        "end_ms": pts_ms or 0,
    }
    # control sequences (ffmpeg dvdsubdec layout): each block is
    # [2-byte date in 1/32 s units][2-byte next offset][commands...] [0xFF].
    # The first block (date 0) starts the display; a later block sets the
    # end. Track per-block dates.
    palette = [0] * 16
    alpha = [0] * 16
    first = True
    off = first_ctl
    while off + 4 <= total:
        date = (data[off] << 8) | data[off + 1]
        next_ctl = (data[off + 2] << 8) | data[off + 3] if off + 4 <= total else total
        if first:
            # The first block's date is relative to the packet PTS: 0 means
            # "show immediately".
            spu["start_ms"] = (pts_ms or 0) + ((date << 10) // 90)
            first = False
        else:
            spu["end_ms"] = (pts_ms or 0) + ((date << 10) // 90)
        i = off + 4
        end = next_ctl if off < next_ctl <= total else total
        while i < end:
            cmd = data[i]
            i += 1
            if cmd == 0xFF:
                break
            elif cmd == 0x00:  # menu (forced) subpicture flag
                spu["forced"] = True
            elif cmd == 0x01:  # start display at this block's date
                pass
            elif cmd == 0x02:  # stop display at this block's date
                pass
            elif cmd == 0x03:  # colormap: 2 bytes, 4 entries (high nibble
                # first, per dvdsubdec: colormap[3], [2], [1], [0])
                if i + 2 > end:
                    break
                v = data[i]
                palette[3] = (v >> 4) & 0xF
                palette[2] = v & 0xF
                palette[1] = (data[i + 1] >> 4) & 0xF
                palette[0] = data[i + 1] & 0xF
                i += 2
            elif cmd == 0x04:  # alpha: 4 entries
                if i + 2 > end:
                    break
                v = data[i]
                alpha[3] = (v >> 4) & 0xF
                alpha[2] = v & 0xF
                alpha[1] = (data[i + 1] >> 4) & 0xF
                alpha[0] = data[i + 1] & 0xF
                i += 2
            elif cmd == 0x05:  # coordinates
                if i + 6 > total:
                    break
                x1 = ((data[i] & 0x3F) << 4) | (data[i + 1] >> 4)
                x2 = ((data[i + 1] & 0x0F) << 8) | data[i + 2]
                y1 = ((data[i + 3] & 0x3F) << 4) | (data[i + 4] >> 4)
                y2 = ((data[i + 4] & 0x0F) << 8) | data[i + 5]
                spu["width"] = x2 - x1 + 1
                spu["height"] = y2 - y1 + 1
                i += 6
            elif cmd == 0x06:  # field offsets
                if i + 4 > end:
                    break
                spu["fields"] = ((data[i] << 8) | data[i + 1], (data[i + 2] << 8) | data[i + 3])
                i += 4
            elif cmd == 0x07:  # crop / forced display
                if i + 2 > total:
                    break
                ln = ((data[i] & 0x3F) << 8) | data[i + 1]
                spu["forced"] = True
                i += ln
            elif cmd in (0x83, 0x84, 0x85, 0x86):
                # HD variants; 0x85 behaves like 0x05 with 8-bit RLE.
                if cmd == 0x85 and i + 6 <= end:
                    x1 = (data[i] << 4) | (data[i + 1] >> 4)
                    x2 = ((data[i + 1] & 0x0F) << 8) | data[i + 2]
                    y1 = (data[i + 3] << 4) | (data[i + 4] >> 4)
                    y2 = ((data[i + 4] & 0x0F) << 8) | data[i + 5]
                    spu["width"] = x2 - x1 + 1
                    spu["height"] = y2 - y1 + 1
                    spu["rle8"] = True
                    i += 6
                else:
                    break  # HD-disk SPUs are out of scope
            else:
                break
        if next_ctl <= off:
            break
        off = next_ctl
    spu["palette"] = palette
    spu["alpha"] = alpha
    return spu


def _decode_spu_rle(spu: dict) -> Optional[List[int]]:
    """Decode SPU RLE into a flat list of palette indices (0..15), row-major.

    SPU pixel data is interlaced: field offsets (command 0x06) point at the
    two fields. The run codes are a bit stream (ffmpeg dvdsubdec):
    2-bit mode: nibble-prefix run lengths with 4 colors; 8-bit mode: 1-8 bit
    color, run length 1..16383. End-of-line happens implicitly at width; the
    stream is byte-aligned per line.
    """
    w, h = spu["width"], spu["height"]
    rle = spu["rle"]
    is8 = spu.get("rle8", False)
    if w <= 0 or h <= 0 or not rle:
        return None
    field1, field2 = spu.get("fields") or (None, None)
    if field1 is None or field1 >= len(rle):
        return None

    class _Bits:
        __slots__ = ("data", "bitpos", "nbits")

        def __init__(self, data, bitpos=0):
            self.data = data
            self.bitpos = bitpos

        def get_bits(self, n: int) -> int:
            v = 0
            for _ in range(n):
                byte = self.bitpos >> 3
                if byte >= len(self.data):
                    return 0
                bit = (self.data[byte] >> (7 - (self.bitpos & 7))) & 1
                v = (v << 1) | bit
                self.bitpos += 1
            return v

        def align(self) -> None:
            self.bitpos = (self.bitpos + 7) & ~7

    def decode_run_2bit(gb):
        v, t = 0, 1
        while v < t and t <= 0x40:
            v = (v << 4) | gb.get_bits(4)
            t <<= 2
        color = v & 3
        if v < 4:
            return INT_MAX, color
        return v >> 2, color

    def decode_run_8bit(gb):
        has_run = gb.get_bits(1)
        color = gb.get_bits(2 + 6 * gb.get_bits(1))
        if has_run:
            if gb.get_bits(1):
                ln = gb.get_bits(7)
                if ln == 0:
                    ln = INT_MAX
                else:
                    ln += 9
            else:
                ln = gb.get_bits(3) + 2
        else:
            ln = 1
        return ln, color

    INT_MAX = 1 << 30

    def decode_field(offset: int, rows: int):
        out = []
        gb = _Bits(rle, offset * 8)
        for _ in range(rows):
            row = []
            col = 0
            while col < w:
                if is8:
                    length, color = decode_run_8bit(gb)
                else:
                    length, color = decode_run_2bit(gb)
                if length != INT_MAX and length > w - col:
                    return None
                length = min(length, w - col)
                row.extend([color] * length)
                col += length
                if col >= w:
                    gb.align()
            out.append(row)
        return out

    half_rows = (h + 1) // 2
    top = decode_field(field1 if field1 is not None else 0, half_rows)
    bottom = decode_field(field2 if field2 is not None else (field1 if field1 is not None else 0), h // 2)
    if top is None or bottom is None:
        return None
    out: List[int] = []
    for row_idx in range(h):
        if row_idx % 2 == 0:
            row = top[row_idx // 2] if row_idx // 2 < len(top) else [0] * w
        else:
            row = bottom[row_idx // 2] if row_idx // 2 < len(bottom) else [0] * w
        out.extend(row)
    return out


def parse_mpeg_spu(data: bytes, packet_anchors=None):
    """Parse an MPEG-PS byte string carrying dvd_subtitle SPUs.

    The FFmpeg `dvd` muxer (and DVD-Video VOB .sub files) store SPU data
    as private-stream-1 PES payloads of an MPEG-PS/mpeg-1 file. The
    reliable framing signal is the SPU itself: a two-byte total that
    equals the accumulated unit length and a control offset inside it.
    SPUs may span PES packets; a 4-byte timestamp tick value can precede
    some units, so we scan forward for well-formed framing instead of
    trusting packet boundaries.

    packet_anchors, when given, maps each PES packet's byte offset (the
    position ffprobe reports for the packet) to its PTS in ms. Each
    reconstructed SPU is anchored to the PTS of the packet it *starts* in
    — matched by byte position, not by ordinal — so start times map onto
    the media timeline exactly even when the packet list contains extra
    packets (clears, continuations, pads) that produce no display event.
    Packets missing from the map fall back to their PES-header PTS when
    present (raw DVD VOBs carry them).

    Returns a list of events: {start_ms, end_ms, width, height, indices,
    palette(16x (r,g,b,a)), forced}.
    """
    # Walk the PES packets and reconstruct SPU units in order, remembering
    # each packet's byte position so an SPU can be anchored to the packet
    # it starts in. Three shapes occur in practice:
    #  - one SPU per packet, prefixed with a 4-byte tick value plus the
    #    substream id (FFmpeg's `dvd` muxer remuxing MKV-sourced VobSub):
    #    body[5:7] == len(body) - 5,
    #  - one SPU per packet right after the substream id (DVD-Video VOB):
    #    body[1:3] == len(body) - 1,
    #  - raw SPU bytes split across packets, recognized by SPU framing
    #    (total + control offset) inside the concatenated stream.
    anchors = packet_anchors or {}
    bodies: List[Tuple[bytes, Optional[int], int]] = []
    for stream_id, body, pts, pos in _iter_pes(data):
        if not (0x20 <= stream_id <= 0x3F) or not body:
            continue
        pts = anchors.get(pos, pts)
        bodies.append((body, pts))
    units: List[Tuple[bytes, Optional[int]]] = []  # (unit bytes, start packet PTS)
    blob = b""
    blob_pts: List[Tuple[int, Optional[int]]] = []  # (blob offset, packet PTS)
    for body, pts in bodies:
        # One SPU per packet, either right after a 4-byte tick prefix
        # (FFmpeg `dvd` muxer, ticks before the sub id that _iter_pes
        # already stripped) or directly as the whole body (DVD-Video VOB).
        matched = False
        for lead in (0, 3, 4, 5):
            if len(body) > lead + 4:
                total = (body[lead] << 8) | body[lead + 1]
                if total == len(body) - lead:
                    units.append((body[lead:], pts))
                    blob = b""
                    blob_pts = []
                    matched = True
                    break
        if matched:
            continue
        # Continuation: accumulate raw SPU bytes; SPU framing (total +
        # control offset) is found across packet boundaries.
        blob_pts.append((len(blob), pts))
        blob += body
        while blob:
            start, total = _find_spu(blob)
            if total == 0:
                break  # no complete SPU yet; keep accumulating
            # The SPU's start position decides which packet's PTS anchors
            # it: the packet that carries the first SPU byte (the last
            # packet whose blob offset is at or before the unit start).
            unit_pts = pts
            for off, p in blob_pts:
                if off <= start:
                    unit_pts = p
                else:
                    break
            units.append((blob[start : start + total], unit_pts))
            blob = blob[start + total :]
            blob_pts = [(off - (start + total), p) for off, p in blob_pts]
    collected: List[dict] = []
    for unit, pts in units:
        spu = _parse_spu(unit, pts)
        if spu is None or spu["width"] <= 0 or spu["height"] <= 0:
            continue
        collected.append(spu)
    events: List[dict] = []
    for spu in collected:
        indices = _decode_spu_rle(spu)
        if not indices:
            continue
        start_ms = spu["start_ms"]
        end_ms = spu["end_ms"]
        if end_ms is None or end_ms <= start_ms:
            continue
        events.append(_event(spu, indices, start_ms, end_ms))
    return events


def _find_spu(blob: bytes):
    """Locate the first well-formed SPU framing in blob.

    Returns (start, total): total == 0 means no complete SPU is available
    (either no framing found in the prologue or the first candidate is
    still incomplete).
    """
    limit = min(len(blob) - 6, 32)
    for i in range(0, max(0, limit)):
        total = (blob[i] << 8) | blob[i + 1]
        ctl = (blob[i + 2] << 8) | blob[i + 3]
        if total < 16 or total > MAX_SPU_BYTES or not (4 <= ctl < total):
            continue
        if i + total <= len(blob):
            return i, total
        return i, 0  # framed but incomplete; wait for more bytes
    return 0, 0


def _event(spu: dict, indices: List[int], start_ms=None, end_ms=None) -> dict:
    # The decoded indices are RLE colors 0..3, not palette entries. The
    # stream carries only palette *offsets* (colormap) — no colors — so the
    # worker renders a readable grayscale image directly from the colors:
    # transparent colors become white; opaque colors become dark text on
    # the white background (the .idx palette, when available, is applied
    # by the Go side's sidecar path; see README OCR section).
    alphas = spu["alpha"][:4]
    palette = []
    for c in range(4):
        a = min(alphas[c], 15)
        if a == 0:
            palette.append((255, 255, 255, 0))  # transparent → white bg
        else:
            palette.append((0, 0, 0, a * 17))  # opaque → dark glyphs
    # Palette order: entry 0 must be the *transparent background* regardless
    # of which color it maps to (DVD color 0 is background in practice).
    for _ in range(12):
        palette.append((255, 255, 255, 0))
    return {
        "start_ms": spu["start_ms"] if start_ms is None else start_ms,
        "end_ms": spu["end_ms"] if end_ms is None else end_ms,
        "width": spu["width"],
        "height": spu["height"],
        "indices": list(indices),
        "palette": palette,
        "forced": spu["forced"],
    }
