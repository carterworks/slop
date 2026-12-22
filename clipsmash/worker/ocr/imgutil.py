"""Image composition helpers for the OCR worker.

Converts decoded display events (either PGS RGBA rows or VobSub palette
indices) into grayscale PIL images optimized for OCR: transparent pixels
become white, opaque pixels keep their composited luminance, and tiny
images are upscaled so tesseract sees sane glyph sizes.
"""

from __future__ import annotations

from typing import List, Optional, Tuple

try:
    from PIL import Image

    HAVE_PIL = True
except ImportError:  # pragma: no cover
    Image = None
    HAVE_PIL = False


def pgs_rows_to_gray(rows, width: int, height: int):
    """PGS RGBA rows -> PIL grayscale image (white background).

    The glyph shape is what recognition needs, not the palette colors:
    subtitle palettes (light fill + dark border) are authored for dark
    video and read as hollow shapes on a white canvas. Every opaque pixel
    is therefore drawn as a dark glyph, alpha-composited toward white at
    the anti-aliased edges. This is polarity-free: it works for both
    light-text-with-dark-border and dark-text palettes.
    """
    if Image is None:
        raise RuntimeError("Pillow is required for image composition")
    img = Image.new("L", (width, height), 255)
    px = img.load()
    for y, row in enumerate(rows):
        base = 0
        for x in range(width):
            a = row[base + 3]
            if a > 8:
                # alpha-composite a black glyph: value = 255 - alpha
                px[x, y] = 255 - a
            base += 4
    return img


def vobsub_indices_to_gray(indices, width: int, height: int, palette):
    """VobSub index list -> PIL grayscale image (white background)."""
    if Image is None:
        raise RuntimeError("Pillow is required for image composition")
    img = Image.new("L", (width, height), 255)
    px = img.load()
    for y in range(height):
        for x in range(width):
            idx = indices[y * width + x]
            r, g, b, a = palette[idx % len(palette)]
            if a > 8:
                px[x, y] = (r * 299 + g * 587 + b * 114) // 1000
    return img


def upscale(img, min_height: int = 40):
    """Upscale tiny images so OCR sees readable glyph heights (nearest)."""
    w, h = img.size
    if h >= min_height or h == 0:
        return img
    factor = max(1, min(6, round(min_height / h)))
    if factor <= 1:
        return img
    return img.resize((w * factor, h * factor), Image.NEAREST)


def contrast(img, cut_low: int = 96, cut_high: int = 160):
    """Push mid-tones to the extremes so tesseract sees clean glyphs."""
    px = img.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            v = px[x, y]
            if v < cut_low:
                px[x, y] = 0
            elif v > cut_high:
                px[x, y] = 255
    return img
