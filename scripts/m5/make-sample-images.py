"""Draws the "Try a sample" images in apps/web/public/samples (M5 slice 7; FRONTEND 4.2, 12 "Samples").

Each sample is the team's RECONSTRUCTED text of Fixture A or B (tests/reconstructed/, not the government's wording),
optionally with one detail changed, under a visible "SAMPLE, not a real circular" line. A browser renders the
HTML (Pillow cannot shape Devanagari without libraqm), the same way tests/m3/assets were made.

M6 adds the demo samples for the remaining outcomes: a superseded SYNTHETIC demo order (tests/demo-text/, matched
against corpus/demo/, which the local dev server loads), Fixture B for another class (NOT_APPLICABLE), Fixture A with
the date line left out (REVIEW_REQUIRED, missing issue date; used for the assisted correction), and a blurred photo
of Fixture A (REVIEW_REQUIRED, unreadable). A sample may carry a short tag in its header so that two samples of the
same text are different files.

Usage: python scripts/m5/make-sample-images.py <path-to-chrome-or-edge> <scratch-dir> [sample-id ...]
(with ids, only those images are drawn; the others are left byte-for-byte as they are)
"""
import html
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'apps' / 'web' / 'public' / 'samples'
W, H, MARGIN, LINE_H, SIZE = 2300, 860, 70, 46, 28
HEADER = 'नमूना / SAMPLE: not a real circular. For trying the tool only.'


def lines(name: str, folder: str = 'reconstructed') -> list[str]:
    text = (ROOT / 'tests' / folder / f'{name}.txt').read_text(encoding='utf8')
    return [l for l in text.splitlines() if l.strip() and not l.startswith('#')]


def changed(name: str, old: str, new: str) -> list[str]:
    src = lines(name)
    assert sum(old in l for l in src) == 1, (name, old)
    return [l.replace(old, new) for l in src]


# id -> text lines. Ids are referenced by apps/web/src/samples/samples.ts.
SAMPLES = {
    'sample-match': lines('fixture-a.hi'),
    'sample-conflict': changed('fixture-a.hi', '9:30', '10:00'),
    'sample-altered-date': changed('fixture-a.hi', '17.12.2026', '15.12.2026'),
    # Hindi: in the English text Tesseract reads the Roman numeral of "Classes I to VIII" as "|" (REVIEW_REQUIRED).
    'sample-past-order': lines('fixture-b.hi'),
    # M6 demo samples.
    'sample-superseded': lines('demo-order-1.hi', 'demo-text'),
    'sample-other-class': lines('fixture-b.hi'),
    'sample-missing-date': [l for l in lines('fixture-a.hi') if '17.12.2026' not in l],
    'sample-blurry': lines('fixture-a.hi'),
}

# Header tags (to keep files distinct) and CSS blur in px, per sample.
TAGS = {'sample-other-class': 'B2', 'sample-blurry': 'A5'}
BLUR = {'sample-blurry': 3.2}


def page(body_lines: list[str], tag: str | None = None, blur: float = 0) -> str:
    text = f'{HEADER} [{tag}]' if tag else HEADER
    head = f'<div style="font-weight:bold;border:3px dashed #555;padding:4px 12px;margin-bottom:24px;display:inline-block">{html.escape(text)}</div>'
    body = ''.join(f'<div>{html.escape(l)}</div>' for l in body_lines)
    if blur:  # only the circular's text: the SAMPLE header stays sharp
        body = f'<div style="filter:blur({blur}px)">{body}</div>'
    style = f"margin:{MARGIN}px;background:#fff;color:#000;font:{SIZE}px 'Nirmala UI',Arial;line-height:{LINE_H}px;white-space:nowrap"
    return f'<!doctype html><meta charset="utf-8"><body style="{style}">{head}{body}</body>'


if __name__ == '__main__':
    browser, scratch = sys.argv[1], Path(sys.argv[2])
    scratch.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[3:])
    for sid, body in SAMPLES.items():
        if only and sid not in only:
            continue
        src = scratch / f'{sid}.html'
        src.write_text(page(body, TAGS.get(sid), BLUR.get(sid, 0)), encoding='utf8')
        subprocess.run([browser, '--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking',
                        '--disable-component-update', '--disable-sync', '--disable-extensions', f'--user-data-dir={scratch / "profile"}',
                        '--hide-scrollbars', f'--window-size={W},{H}', f'--screenshot={OUT / (sid + ".png")}', src.as_uri()], check=True)
        print('wrote', OUT / f'{sid}.png')
