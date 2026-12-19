/**
 * Reads image type and pixel size from the file header only (BACKEND 4.1 step 7, M3-0 limits), without decoding.
 * Magic bytes decide the type; the declared MIME type is never trusted.
 */
export interface ImageHeader {
  type: 'png' | 'jpeg';
  widthPx: number;
  heightPx: number;
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function readImageHeader(b: Uint8Array): ImageHeader | null {
  if (b.length >= 24 && PNG_MAGIC.every((v, i) => b[i] === v)) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    // IHDR is the first chunk: length(4) "IHDR"(4) width(4) height(4).
    if (String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!) !== 'IHDR') return null;
    const widthPx = dv.getUint32(16);
    const heightPx = dv.getUint32(20);
    return widthPx > 0 && heightPx > 0 ? { type: 'png', widthPx, heightPx } : null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // Walk the JPEG segments to the first start-of-frame marker (SOF0..SOF15 except DHT, JPG, DAC).
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      if (marker === 0xff) {
        i += 1;
        continue;
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        i += 2;
        continue;
      }
      const len = (b[i + 2]! << 8) | b[i + 3]!;
      if (len < 2) return null;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        const heightPx = (b[i + 5]! << 8) | b[i + 6]!;
        const widthPx = (b[i + 7]! << 8) | b[i + 8]!;
        return widthPx > 0 && heightPx > 0 ? { type: 'jpeg', widthPx, heightPx } : null;
      }
      i += 2 + len;
    }
  }
  return null;
}
