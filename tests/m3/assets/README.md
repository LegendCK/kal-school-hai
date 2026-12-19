# Synthetic OCR test images (M3)

Clean, computer-drawn images of the **reconstructed** fixture text in `tests/reconstructed/` (not government wording,
not scans). They prove the local Tesseract.js pipeline end to end; they say nothing about accuracy on real photographed
or scanned notices, which the M3-7 calibration measures on real samples.

| File | Source text | Made with | Size |
|---|---|---|---|
| `fixture-b.en.png` | `fixture-b.en.txt` | Pillow 11.2.1, Arial 28 px | 2300 × 800, grey |
| `fixture-b.hi.png` | `fixture-b.hi.txt` | Microsoft Edge headless, Nirmala UI 28 px | 2300 × 800 |
| `fixture-a.hi.png` | `fixture-a.hi.txt` | Microsoft Edge headless, Nirmala UI 28 px | 2300 × 800 |

Regenerate with `python scripts/m3/make-test-images.py <html-dir>`, then for each Hindi page:

```sh
msedge --headless=new --disable-gpu --no-first-run --disable-background-networking --disable-component-update \
  --disable-sync --disable-extensions --user-data-dir=<scratch-dir> --hide-scrollbars --window-size=2300,800 \
  --screenshot=tests/m3/assets/<name>.png file:///<html-dir>/<name>.html
```

Pillow is not used for Hindi because without libraqm it does not shape Devanagari (matras land in the wrong place).
