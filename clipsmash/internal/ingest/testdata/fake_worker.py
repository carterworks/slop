#!/usr/bin/env python3
"""Fake OCR worker for Go integration tests.

Ignores the staged stream and emits a fixed segment list derived from the
manifest's source identity, so the Go pipeline can be tested end to end
without a real OCR engine. Invoked as: python3 fake_worker.py <manifest>
"""
import json
import os
import sys

if "--check" in sys.argv:
    # Contract requires a --check self-test that reports engine availability.
    print(json.dumps({"ok": True, "engines": ["fake"]}))
    raise SystemExit(0)

mf = json.load(open(sys.argv[1], encoding="utf-8"))
res = {
    "version": 1,
    "language": mf["source"].get("language") or "en",
    "engine": {"name": "fake", "version": "test", "model": "fixture"},
    "stats": {"events_decoded": 2, "events_ocr": 2, "duration_ms": 1},
    "segments": [
        {"start_ms": 10000, "end_ms": 12000, "text": "alpha bravo charlie"},
        {"start_ms": 15000, "end_ms": 17500, "text": "delta echo foxtrot"},
    ],
    "warnings": [],
}
out = mf["output"]["result_path"]
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", encoding="utf-8") as f:
    json.dump(res, f, ensure_ascii=False)
print("fake worker ok")
