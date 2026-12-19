/**
 * Turns PDF.js text items of one page into ordered lines with normalised boxes (M3-0 design, section 7).
 * Pure and deterministic, so the browser and the worker build identical lines from identical items.
 * PDF user space has its origin at the bottom left; output boxes are top-left based, 0..1 of the page.
 */

export interface PdfTextItem {
  str: string;
  /** PDF.js transform [a, b, c, d, e, f]: e, f = x, y of the baseline origin in PDF points. */
  transform: readonly number[];
  width: number;
  height: number;
}

export interface PageLine {
  lineId: string;
  text: string;
  bbox: { left: number; top: number; width: number; height: number };
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 1e6) / 1e6;

export function lineId(page: number, index: number): string {
  return `p${page}-l${String(index).padStart(2, '0')}`;
}

export function buildPageLines(page: number, items: readonly PdfTextItem[], pageWidth: number, pageHeight: number): PageLine[] {
  const usable = items
    .filter((i) => i.str.trim().length > 0 && i.transform.length >= 6)
    .map((i) => ({ str: i.str, x: i.transform[4]!, y: i.transform[5]!, w: i.width, h: Math.abs(i.height) || Math.abs(i.transform[3]!) || 1 }));
  if (!usable.length || pageWidth <= 0 || pageHeight <= 0) return [];

  // Top to bottom (larger y first), then left to right; ties broken by text for full determinism.
  usable.sort((a, b) => b.y - a.y || a.x - b.x || a.str.localeCompare(b.str));

  const groups: (typeof usable)[] = [];
  for (const it of usable) {
    const g = groups[groups.length - 1];
    // Same line when the baselines are within half the smaller glyph height.
    if (g && Math.abs(g[0]!.y - it.y) <= 0.5 * Math.min(g[0]!.h, it.h)) g.push(it);
    else groups.push([it]);
  }

  return groups.map((g, n) => {
    g.sort((a, b) => a.x - b.x || a.str.localeCompare(b.str));
    let text = '';
    let prevEnd: number | null = null;
    for (const it of g) {
      const gap = prevEnd === null ? 0 : it.x - prevEnd;
      if (prevEnd !== null && gap > 0.25 * it.h && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' ';
      text += it.str;
      prevEnd = it.x + it.w;
    }
    const left = Math.min(...g.map((i) => i.x));
    const right = Math.max(...g.map((i) => i.x + i.w));
    const top = Math.max(...g.map((i) => i.y + i.h));
    const bottom = Math.min(...g.map((i) => i.y));
    return {
      lineId: lineId(page, n + 1),
      text: text.replace(/\s+/gu, ' ').trim(),
      bbox: {
        left: round(clamp01(left / pageWidth)),
        top: round(clamp01(1 - top / pageHeight)),
        width: round(clamp01((right - left) / pageWidth)),
        height: round(clamp01((top - bottom) / pageHeight)),
      },
    };
  });
}
