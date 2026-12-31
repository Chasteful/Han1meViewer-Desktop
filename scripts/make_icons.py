#!/usr/bin/env python3
"""Generate the square, transparent Han1meViewer app icons.

Source : assets/brand/hanime1-favicon.png  (the 51x75 red "H" favicon from hanime1.me)
Output : src-tauri/icons/32x32.png
         src-tauri/icons/64x64.png
         src-tauri/icons/128x128.png
         src-tauri/icons/128x128@2x.png  (256x256)
         src-tauri/icons/icon.ico         (16/24/32/48/64/128/256)
         src-tauri/icons/icon.icns        (macOS app bundle icon, 16..1024)

The favicon is scaled uniformly (never stretched) to 90% of the square canvas
height and centred on a fully transparent background. Only the files listed in
tauri.conf.json -> bundle.icon are produced.

Requires Pillow:  python scripts/make_icons.py
"""
from __future__ import annotations

import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "brand", "hanime1-favicon.png")
OUT = os.path.join(ROOT, "src-tauri", "icons")

# glyph height relative to the square canvas; the width follows the original
# 51:75 aspect ratio so the "H" is never stretched.
GLYPH_HEIGHT = 0.90

PNG_SIZES = {
    "32x32.png": 32,
    "64x64.png": 64,
    "128x128.png": 128,
    "128x128@2x.png": 256,
}
ICO_SIZES = (16, 24, 32, 48, 64, 128, 256)
ICNS_SIZES = (16, 32, 64, 128, 256, 512, 1024)


def render(size: int) -> Image.Image:
    """Uniformly scale the favicon into a transparent square `size` canvas."""
    src = Image.open(SRC).convert("RGBA")
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    height = max(1, round(size * GLYPH_HEIGHT))
    width = max(1, round(src.width * height / src.height))
    glyph = src.resize((width, height), Image.LANCZOS)
    canvas.alpha_composite(glyph, ((size - width) // 2, (size - height) // 2))
    return canvas


def main() -> None:
    if not os.path.exists(SRC):
        raise SystemExit(f"favicon source not found: {SRC}")
    os.makedirs(OUT, exist_ok=True)

    for name, size in PNG_SIZES.items():
        render(size).save(os.path.join(OUT, name), optimize=True)

    # Build the .ico from separately rendered frames (best quality per size).
    big = render(256)
    frames = [render(size) for size in ICO_SIZES if size != 256]
    big.save(
        os.path.join(OUT, "icon.ico"),
        format="ICO",
        sizes=[(size, size) for size in ICO_SIZES],
        append_images=frames,
        bitmap_format="bmp",
    )

    # macOS app bundle icon: one .icns containing every required representation.
    icns_frames = [render(size) for size in ICNS_SIZES]
    icns_frames[-1].save(
        os.path.join(OUT, "icon.icns"),
        format="ICNS",
        append_images=icns_frames[:-1],
    )
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
