#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow>=10"]
# ///
# Run with: uv run worker.py <manifest.json>
# uv provisions the Python runtime and Pillow automatically (PEP 723);
# tesseract must still be on PATH for the recognition engine.
"""OCR worker for clipsmash.

Reads a manifest written by the Go application, decodes the staged image
subtitle stream (PGS .sup or VobSub/mpeg-spu), composites each display
event to an image, recognizes the text with the configured engine, and
writes a result JSON with timestamped text segments. It never touches the
application database; Go owns all catalog writes.

Usage: python3 worker.py <manifest.json> [--check]

With --check the worker prints a JSON availability report
({ok, engines:[...]}) instead of running a job.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import imgutil
import pgs
import vobsub

CONTRACT_VERSION = 1
MAX_WARNINGS = 20


class WorkerError(Exception):
    """Fatal worker error; message surfaces in Go job diagnostics."""


def check():
    """Report worker availability as JSON to stdout."""
    engines = []
    detail = []
    if imgutil.HAVE_PIL:
        engines.append("tesseract")
    else:
        detail.append("Pillow not importable")
    tesseract = shutil.which("tesseract")
    if tesseract:
        try:
            out = subprocess.run(
                [tesseract, "--version"], capture_output=True, text=True, timeout=15
            )
            version = (out.stderr or out.stdout).splitlines()[0].strip()
        except Exception as exc:  # pragma: no cover
            version = "tesseract (version check failed: %s)" % exc
    else:
        version = None
        detail.append("tesseract binary not found on PATH")
    ok = bool(engines) and tesseract is not None
    report = {"ok": ok, "engines": engines, "detail": "; ".join(detail)}
    if version:
        report["version"] = version
    print(json.dumps(report))


def load_manifest(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        mf = json.load(f)
    if mf.get("version") != CONTRACT_VERSION:
        raise WorkerError("unsupported manifest version %r" % mf.get("version"))
    for key in ("media", "source", "extracted", "engine", "output"):
        if key not in mf:
            raise WorkerError("manifest missing %r" % key)
    if not mf["extracted"].get("path"):
        raise WorkerError("manifest missing extracted.path")
    if not mf["output"].get("result_path"):
        raise WorkerError("manifest missing output.result_path")
    return mf


def decode_events(mf: dict):
    """Decode the staged input into display events.

    Returns (events, warnings): events carry start_ms/end_ms and either
    RGBA rows (PGS) or palette indices (VobSub).
    """
    fmt = (mf["extracted"].get("format") or "").strip().lower()
    path = mf["extracted"]["path"]
    packet_times = mf["output"].get("packet_times_ms") or []
    packet_anchors = mf["output"].get("packet_anchors") or {}
    with open(path, "rb") as f:
        data = f.read()
    if fmt == "sup":
        track = pgs.parse_sup(data)
        events = []
        # PGS has no explicit end time: a display lasts until the next
        # display set starts, or until a clear (empty) display set arrives —
        # the decoder already closes events at those boundaries, so the
        # event's own end_ms is authoritative. Only unclosed final events
        # (and overlong intervals) get adjusted here, so a subtitle cleared
        # after two seconds does not stay active until the next spoken cue
        # (which would defeat max_gap_ms and allow false cross-cue matches
        # across silence).
        ordered = sorted(track.events, key=lambda e: e.start_ms)
        for ev in ordered:
            rendered = track.render(ev)
            if rendered is None:
                continue
            w, h, rows, _pal = rendered
            if w <= 0 or h <= 0:
                continue
            start = ev.start_ms
            end = ev.end_ms
            if end <= start:
                # Last event never closed by a successor: bounded default.
                end = min(start + 5_000, start + 10_000)
            end = min(end, start + 10_000)
            events.append(
                {
                    "start_ms": start,
                    "end_ms": end,
                    "kind": "rows",
                    "width": w,
                    "height": h,
                    "rows": rows,
                }
            )
        warnings = []
        if track.truncated:
            warnings.append("PGS stream was truncated; some events may be missing")
        return events, warnings
    if fmt == "mpeg-spu":
        anchors = {int(k): int(v) for k, v in packet_anchors.items()}
        if not anchors and packet_times:
            # Legacy manifests (contract v1 without positions): fall back
            # to the ffprobe ordinal list, which is only correct when the
            # packet list is one-per-event.
            anchors = {i: t for i, t in enumerate(packet_times)}
        parsed = vobsub.parse_mpeg_spu(data, anchors or None)
        events = []
        for ev in parsed:
            if ev["width"] <= 0 or ev["height"] <= 0:
                continue
            events.append(
                {
                    "start_ms": ev["start_ms"],
                    "end_ms": ev["end_ms"],
                    "kind": "indices",
                    "width": ev["width"],
                    "height": ev["height"],
                    "indices": ev["indices"],
                    "palette": ev["palette"],
                }
            )
        warnings = []
        if anchors or packet_times:
            events = [e for e in events if e["end_ms"] > e["start_ms"]]
        return events, warnings
    raise WorkerError("unsupported extracted format %r" % fmt)


def ocr_image(img, engine: dict) -> str:
    """Run one image through the configured engine, return text."""
    name = (engine.get("name") or "tesseract").strip().lower()
    if name != "tesseract":
        raise WorkerError("unsupported engine %r" % name)
    tesseract = shutil.which("tesseract")
    if not tesseract:
        raise WorkerError("tesseract binary not found on PATH")
    import tempfile

    tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
    try:
        img.save(tmp.name, format="PNG")
        tmp.close()
        proc = subprocess.run(
            [tesseract, tmp.name, "stdout", "--psm", "6"],
            capture_output=True,
            text=True,
            timeout=120,
        )
        if proc.returncode != 0:
            raise WorkerError("tesseract failed: %s" % (proc.stderr or "").strip()[:400])
        return proc.stdout.strip()
    finally:
        os.unlink(tmp.name)


def run(mf: dict) -> dict:
    started = time.time()
    events, warnings = decode_events(mf)
    debug_dir = mf["output"].get("debug_dir") or ""
    debug_limit = int(mf["output"].get("debug_images") or 0)
    debug_count = 0

    segments = []
    for ev in events:
        if ev["kind"] == "rows":
            img = imgutil.pgs_rows_to_gray(ev["rows"], ev["width"], ev["height"])
        else:
            img = imgutil.vobsub_indices_to_gray(
                ev["indices"], ev["width"], ev["height"], ev["palette"]
            )
        img = imgutil.contrast(imgutil.upscale(img))
        if debug_dir and debug_count < debug_limit:
            os.makedirs(debug_dir, exist_ok=True)
            img.save(
                os.path.join(debug_dir, "img%06d_%09d.png" % (debug_count, ev["start_ms"]))
            )
            debug_count += 1
        text = ocr_image(img, mf["engine"])
        text = text.strip()
        if not text:
            continue
        segments.append(
            {"start_ms": ev["start_ms"], "end_ms": ev["end_ms"], "text": text}
        )
        if len(segments) >= pgs.MAX_EVENTS:
            warnings.append("event limit reached; output truncated")
            break

    return {
        "version": CONTRACT_VERSION,
        "language": mf["source"].get("language") or "",
        "engine": {"name": (mf["engine"].get("name") or "tesseract").lower()},
        "stats": {
            "events_decoded": len(events),
            "events_ocr": len(segments),
            "duration_ms": int((time.time() - started) * 1000),
        },
        "segments": segments,
        "warnings": warnings[:MAX_WARNINGS],
    }


def main(argv: List[str]) -> int:
    if "--check" in argv:
        check()
        return 0
    if len(argv) != 2:
        print("usage: worker.py <manifest.json>", file=sys.stderr)
        return 2
    try:
        mf = load_manifest(argv[1])
        result = run(mf)
    except WorkerError as exc:
        print("ocr worker error: %s" % exc, file=sys.stderr)
        return 1
    except Exception as exc:  # unexpected: still report as failure
        print("ocr worker crashed: %r" % exc, file=sys.stderr)
        return 1
    out = mf["output"]["result_path"]
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)
    os.replace(tmp, out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
