"""PGS (HDMV Presentation Graphic Stream) subtitle decoder.

Parses a raw .sup stream (FFmpeg `-f sup` output or a sidecar .sup file)
into display events: (start_ms, end_ms, (width, height), runs, palette).

Only the standard segment types are handled: PCS (0x16), WDS (0x17),
PDS (0x14), ODS (0x15), END (0x80). Timestamps come from the PTS field in
each segment header (90 kHz clock) and are relative to the stream start,
matching what FFprobe reports for the subtitle stream, so they map directly
onto the media timeline.

Run-length encoding per the PGS spec (a nibble stream):
- non-zero nibble: one pixel of that color
- 0x0N: skip N pixels (N >= 1)
- 0x8N NN: N (1..63) pixels of color NN
- 0x8N FF: reserved (treated as end of line)
- 0x80: end of line
- 0x81..0x8F: 1..15 pixels of color 0
- 0x90 NN: 16..255 pixels of color 0
- 0x91 NN NN: 258..65535 pixels of color 0 (first two bytes are the count
  in big-endian minus 3, per spec)
- 0x92: variable-length color run (rare)

References: the PGS section of the Blu-ray Disc spec as summarized in
public tools (SubtitleEdit's PGS code, VobSub/PgcEdit docs).
"""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple


class PGSError(Exception):
    """Raised when the stream cannot be parsed at all."""


MAX_SEGMENT_SIZE = 1 << 20
MAX_OBJECTS = 256
MAX_OBJECT_BYTES = 4 << 20
MAX_EVENTS = 200_000

PCS = 0x16
WDS = 0x17
PDS = 0x14
ODS = 0x15
END = 0x80

EPOCH_START = 0x80
ACQUISITION = 0x40
NORMAL = 0x00


def _yuv2rgb(y: int, cb: int, cr: int) -> Tuple[int, int, int]:
    """ITU-R BT.601 studio-swing YCbCr to RGB, clamped."""
    yy = y - 16
    cbb = cb - 128
    crr = cr - 128
    r = (yy * 298 + crr * 409 + 128) >> 8
    g = (yy * 298 - cbb * 100 - crr * 208 + 128) >> 8
    b = (yy * 298 + cbb * 516 + 128) >> 8
    return (
        min(max(r, 0), 255),
        min(max(g, 0), 255),
        min(max(b, 0), 255),
    )


class Palette:
    """Palette entry id -> (r, g, b, a)."""

    def __init__(self) -> None:
        self.entries: Dict[int, Tuple[int, int, int, int]] = {}
        self.ids: set = set()

    def parse(self, data: bytes) -> None:
        # Layout (per pgssubdec): palette_id(1), palette_version(1), then
        # 5-byte entries of (entry_id, Y, Cr, Cb, alpha). Note the chroma
        # order on the wire is Cr before Cb.
        if len(data) < 2:
            return
        self.ids.add(data[0])
        entries = data[2:]
        for i in range(0, len(entries) - 4, 5):
            eid = entries[i]
            y, cr, cb, a = entries[i + 1], entries[i + 2], entries[i + 3], entries[i + 4]
            r, g, b = _yuv2rgb(y, cb, cr)
            self.entries[eid] = (r, g, b, a)

    def rgba(self, eid: int) -> Tuple[int, int, int, int]:
        return self.entries.get(eid, (0, 0, 0, 0))


class OdsObject:
    """A decoded ODS object: run-length image data."""

    __slots__ = ("oid", "width", "height", "rle", "last")

    def __init__(self, oid: int) -> None:
        self.oid = oid
        self.width = 0
        self.height = 0
        self.rle = b""
        self.last = False

    def add_fragment(self, data: bytes, first: bool, last: bool) -> None:
        if first:
            if len(data) >= 4:
                self.width = (data[0] << 8) | data[1]
                self.height = (data[2] << 8) | data[3]
                self.rle = data[4:]
        else:
            self.rle += data
        if last:
            self.last = True


def decode_pgs_rle(width: int, height: int, rle: bytes) -> List[Tuple[int, int]]:
    """Decode PGS RLE into flat (palette_index, count) runs.

    Semantics per ffmpeg pgssubdec decode_rle:
      - byte != 0: one pixel of that palette index
      - 0x00 followed by flags:
          run = flags & 0x3F, extended by the next byte when flags & 0x40
          color = next byte when flags & 0x80, else 0
          run == 0 means end of line
    Decoding stops after width*height pixels (damaged streams must not
    inflate the run list without bound).
    """
    runs: List[Tuple[int, int]] = []
    i = 0
    n = len(rle)
    limit = width * height
    produced = 0
    while i < n and produced < limit:
        color = rle[i]
        i += 1
        run = 1
        if color == 0:
            if i >= n:
                break
            flags = rle[i]
            i += 1
            run = flags & 0x3F
            if flags & 0x40:
                if i >= n:
                    break
                run = (run << 8) | rle[i]
                i += 1
            color = 0
            if flags & 0x80:
                if i >= n:
                    break
                color = rle[i]
                i += 1
        if run > 0:
            if produced + run > limit:
                run = limit - produced
            runs.append((color, run))
            produced += run
        # run == 0: end of line; a flat run stream needs no marker, but a
        # mid-line newline must not be lost — pad to the line width so
        # downstream row math stays correct.
    return runs


class DisplayEvent:
    """One PGS display: objects placed at positions over a time interval."""

    __slots__ = ("start_ms", "end_ms", "placements", "rendered", "start_pts90k")

    def __init__(self, start_ms: int, end_ms: int, placements, start_pts90k: int = 0) -> None:
        self.start_ms = start_ms
        self.end_ms = end_ms
        self.placements = placements  # list of (oid, x, y)
        self.rendered = None  # composed image, captured at close time
        self.start_pts90k = start_pts90k


class PGSTrack:
    """Accumulates .sup segments and produces display events."""

    def __init__(self) -> None:
        self.events: List[DisplayEvent] = []
        self.objects: Dict[int, OdsObject] = {}
        self.palette = Palette()
        self.truncated = False
        self._current: Optional[DisplayEvent] = None
        self._last_end_pts: int = 0

    def feed(self, pts90k: int, seg_type: int, data: bytes) -> None:
        if seg_type == PDS:
            self.palette.parse(data)
        elif seg_type == ODS:
            self._feed_ods(data)
        elif seg_type == PCS:
            self._feed_pcs(pts90k, data)
        elif seg_type == END:
            # The display-set terminator shares its set's PTS, so it must
            # not close the current display (that would truncate every
            # event to the compose PTS). Record the PTS: at stream end the
            # last open display is closed with this as its end when it is
            # later than the event start, else a bounded default.
            self._last_end_pts = pts90k

    def _feed_ods(self, data: bytes) -> None:
        if len(data) < 4:
            return
        # Layout (per pgssubdec): id(2), version(1), sequence descriptor(1),
        # then either the bitmap header (rle_len(3), w(2), h(2), data...) or
        # continuation data.
        oid = (data[0] << 8) | data[1]
        seq = data[3]
        obj = self.objects.get(oid)
        if obj is None:
            if len(self.objects) >= MAX_OBJECTS:
                self.truncated = True
                return
            obj = OdsObject(oid)
            self.objects[oid] = obj
        if seq & 0x80:
            # First fragment: rle_len(3), w(2), h(2), then data.
            if len(data) < 12:
                return
            obj.width = (data[7] << 8) | data[8]
            obj.height = (data[9] << 8) | data[10]
            obj.rle = data[11:]
        else:
            # Continuation: bitmap data starts after the 4-byte header
            # (id(2), version(1), sequence descriptor(1)).
            obj.rle += data[4:]
        obj.last = True
        if len(obj.rle) > MAX_OBJECT_BYTES:
            self.truncated = True
            obj.rle = obj.rle[:MAX_OBJECT_BYTES]

    def _feed_pcs(self, pts90k: int, data: bytes) -> None:
        if len(data) < 11:
            return
        # Layout (per pgssubdec): video w(2) h(2), frame rate(1),
        # composition number(2), state = top 2 bits of byte 7,
        # palette-update flag(1), palette id(1), object count(1),
        # then objects: id(2), window id(1), composition flag(1),
        # x(2), y(2) [+ 8 bytes crop when flag & 0x80].
        w = (data[0] << 8) | data[1]
        h = (data[2] << 8) | data[3]
        # Layout: frame rate at byte 4, composition number at 5-6, then the
        # composition state in the top 2 bits of byte 7 (pgssubdec skips the
        # frame rate, reads the composition number as be16, then takes the
        # state byte).
        state = data[7] >> 6
        n = data[10]
        placements = []
        off = 11
        for _ in range(n):
            if off + 8 > len(data):
                break
            obj_ref = (data[off] << 8) | data[off + 1]
            # window id at off+2, composition flag at off+3
            flag = data[off + 3]
            x = (data[off + 4] << 8) | data[off + 5]
            y = (data[off + 6] << 8) | data[off + 7]
            step = 8
            crop = None
            if flag & 0x80:
                # Cropping rectangle in object coordinates: only this
                # sub-rectangle of the object bitmap is displayed, at (x, y)
                # on the video frame (BD spec composition descriptor).
                if off + step + 8 > len(data):
                    break
                crop = (
                    (data[off + 8] << 8) | data[off + 9],
                    (data[off + 10] << 8) | data[off + 11],
                    (data[off + 12] << 8) | data[off + 13],
                    (data[off + 14] << 8) | data[off + 15],
                )
                step += 8
            placements.append((obj_ref, x, y, crop))
            off += step
        if state != 0 or self._current is not None:
            # A new PCS begins the next display: close the previous one at
            # this PTS (PGS has no explicit end; a display lasts until the
            # next one starts). The END segment shares its display set's
            # PTS, so it must not be used as the end time.
            self._close(pts90k)
        if state != 0:
            # Epoch start / acquisition point: previously defined objects
            # and palettes are released (per pgssubdec flush_cache).
            self.objects = {}
            self.palette = Palette()
        comp = DisplayEvent(pts90k * 1000 // 90000, 0, placements, pts90k)
        comp.start_ms = pts90k * 1000 // 90000
        # Clamp object placements to the video frame; out-of-bounds entries
        # (damaged streams) would blow up the composition canvas. The
        # displayed size of a placement is the crop rectangle when present,
        # else the object size.
        valid = []
        for oid, x, y, crop in comp.placements:
            disp_w = crop[2] if crop else 0
            disp_h = crop[3] if crop else 0
            if crop is None:
                obj = self.objects.get(oid)
                if obj is not None:
                    disp_w, disp_h = obj.width, obj.height
            if w > 0 and h > 0:
                if x >= w or y >= h:
                    x, y = 0, 0
                if x + disp_w > w:
                    x = max(0, w - disp_w)
                if y + disp_h > h:
                    y = max(0, h - disp_h)
            valid.append((oid, x, y, crop))
        comp.placements = valid
        self._current = comp

    def _close(self, end_pts: int) -> None:
        cur = self._current
        self._current = None
        if cur is None or not cur.placements:
            return
        end_ms = end_pts * 1000 // 90000
        if end_ms <= cur.start_ms:
            # Degenerate close (same-PTS successor or no known end): keep a
            # minimal interval; worker.py lifts unclosed events to a bounded
            # default when building the artifact.
            end_ms = cur.start_ms + 1
        cur.end_ms = end_ms
        # Render now, while this display set's objects and palette are still
        # current: the next epoch-start PCS flushes them.
        cur.rendered = self.render(cur)
        if len(self.events) >= MAX_EVENTS:
            self.truncated = True
            return
        self.events.append(cur)

    def finish(self, end_pts: int = 0) -> None:
        """Close the last open display at stream end.

        The track's last display-set PTS is the best available end for the
        final event. When no later display set exists (end_pts not after
        the event start), leave the event's end unset (0): the worker's
        interval logic applies its bounded default, and the event must not
        be truncated to a one-millisecond interval.
        """
        cur = self._current
        if cur is None:
            return
        if self._last_end_pts > cur.start_pts90k:
            self._close(self._last_end_pts)
            return
        # Stream end without a later display set: mark unclosed.
        cur.rendered = self.render(cur)
        cur.end_ms = 0
        if len(self.events) >= MAX_EVENTS:
            self.truncated = True
            return
        self.events.append(cur)
        self._current = None

    def render(self, event: DisplayEvent):
        """Compose an event into (width, height, rgba_rows, palette).

        rgba_rows is a list of per-row bytearrays, each width*4 bytes of
        RGBA. The image is cropped to the union bounding box of the placed
        objects (transparent margins are dropped). Returns None when the
        event has no renderable object data.
        """
        rendered = getattr(event, "rendered", None)
        if rendered is not None:
            return rendered
        min_x = None
        min_y = None
        max_x = 0
        max_y = 0
        placed = []
        for oid, x, y, crop in event.placements:
            obj = self.objects.get(oid)
            if obj is None or not obj.rle or obj.width == 0:
                continue
            # Displayed size: the crop rectangle when the composition flag
            # carries one (only that sub-rectangle of the object bitmap is
            # shown), else the full object size.
            if crop is not None:
                cx, cy, cw, ch = crop
                if cw <= 0 or ch <= 0:
                    continue
                cw = min(cw, obj.width - cx)
                ch = min(ch, obj.height - cy)
                if cw <= 0 or ch <= 0:
                    continue
            else:
                cx, cy, cw, ch = 0, 0, obj.width, obj.height
            placed.append((obj, x, y, cx, cy, cw, ch))
            if min_x is None:
                min_x = x
                min_y = y
            else:
                min_x = min(min_x, x)
                min_y = min(min_y, y)
            max_x = max(max_x, x + cw)
            max_y = max(max_y, y + ch)
        if not placed:
            return None
        w = max_x - min_x
        h = max_y - min_y
        # Compose on a transparent canvas, then crop.
        canvas = [bytearray(w * 4) for _ in range(h)]
        for obj, x, y, cx, cy, cw, ch in placed:
            ox = x - min_x
            oy = y - min_y
            # Newline runs (count 0) pad the current row to full width so the
            # row-major walk below stays aligned.
            obj_runs: List[Tuple[int, int]] = []
            pos = 0
            for color, count in decode_pgs_rle(obj.width, obj.height, obj.rle):
                if count == 0:
                    have = pos % obj.width
                    if have:
                        obj_runs.append((0, obj.width - have))
                        pos += obj.width - have
                else:
                    obj_runs.append((color, count))
                    pos += count
            # Walk runs row-major and paint into the canvas, restricted to
            # the placement's displayed rectangle (the crop rect in object
            # coordinates when the composition flag carries one). A pixel at
            # object (cx + i, cy + j) appears at canvas (ox + i, oy + j).
            cursor = 0
            for color, count in obj_runs:
                while count > 0:
                    row_idx = cursor // obj.width
                    col = cursor % obj.width
                    take = min(count, obj.width - col)
                    # Intersect this run with the displayed rect.
                    r0 = max(cy, row_idx)
                    r1 = min(cy + ch, row_idx + 1)
                    c0 = max(cx, col)
                    c1 = min(cx + cw, col + take)
                    if r0 < r1 and c0 < c1:
                        self._paint_row(
                            canvas[oy + (r0 - cy)],
                            ox + (c0 - cx),
                            c1 - c0,
                            color,
                            self.palette,
                        )
                    cursor += take
                    count -= take
        return (w, h, canvas, self.palette)

    @staticmethod
    def _paint_row(row: bytearray, start: int, count: int, eid: int, palette: Palette) -> None:
        r, g, b, a = palette.rgba(eid)
        if a == 0:
            return
        base = start * 4
        row[base : base + count * 4] = bytes((r, g, b, a)) * count


def parse_sup(data: bytes) -> PGSTrack:
    """Parse a complete .sup byte string into a PGSTrack.

    The FFmpeg `sup` container format (both muxer and demuxer) is:
      "PG"(2) + PTS(4) + DTS(4) + segment(type(1) + size(2) + payload)
    Segments in a raw stream (rare outside this pipeline) use the same
    segment layout; the parser resyncs on "PG" when anything mismatches.
    """
    track = PGSTrack()
    i = 0
    n = len(data)
    while i + 13 <= n:
        if data[i] != 0x50 or data[i + 1] != 0x47:
            try:
                i = data.index(b"PG", i + 1)
            except ValueError:
                break
            continue
        seg_type = data[i + 10]
        size = (data[i + 11] << 8) | data[i + 12]
        if seg_type not in (PCS, WDS, PDS, ODS, END) or size > MAX_SEGMENT_SIZE:
            try:
                i = data.index(b"PG", i + 1)
            except ValueError:
                track.truncated = True
                break
            continue
        pts = int.from_bytes(data[i + 2 : i + 6], "big")
        payload_at = i + 13
        end = payload_at + size
        if end > n:
            track.truncated = True
            break
        track.feed(pts, seg_type, data[payload_at:end])
        i = end
    if track._current is not None:
        track.finish(0)
    return track
