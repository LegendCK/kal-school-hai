"""Regenerates the synthetic OCR test images in tests/m3/assets (see tests/m3/assets/README.md).

English: drawn with Pillow and Arial, one image line per fixture line.
Hindi:   Pillow cannot shape Devanagari without libraqm, so this writes an HTML page per fixture and a browser renders it
         (README gives the headless command). Only reconstructed fixture text is used; no government document.

Usage: python scripts/m3/make-test-images.py <output-dir-for-html>
"""
import html
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / 'tests' / 'm3' / 'assets'
W, H, MARGIN, LINE_H, SIZE = 2300, 800, 70, 46, 28


def lines(name: str) -> list[str]:
    text = (ROOT / 'tests' / 'reconstructed' / f'{name}.txt').read_text(encoding='utf8')
    return [l for l in text.splitlines() if l.strip() and not l.startswith('#')]


def english(name: str, font_path: str) -> None:
    font = ImageFont.truetype(font_path, SIZE)
    img = Image.new('L', (W, H), 255)
    d = ImageDraw.Draw(img)
    for i, l in enumerate(lines(name)):
        d.text((80, 80 + i * LINE_H), l, fill=0, font=font)
    img.save(ASSETS / f'{name}.png', optimize=True)


def hindi_html(name: str, out: Path) -> None:
    body = ''.join(f'<div>{html.escape(l)}</div>' for l in lines(name))
    style = f"margin:{MARGIN}px;background:#fff;color:#000;font:{SIZE}px 'Nirmala UI';line-height:{LINE_H}px;white-space:nowrap"
    (out / f'{name}.html').write_text(f'<!doctype html><meta charset="utf-8"><body style="{style}">{body}</body>', encoding='utf8')


if __name__ == '__main__':
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    english('fixture-b.en', 'C:/Windows/Fonts/arial.ttf')
    for n in ('fixture-b.hi', 'fixture-a.hi'):
        hindi_html(n, out)
    print('English PNG written; Hindi HTML in', out)
