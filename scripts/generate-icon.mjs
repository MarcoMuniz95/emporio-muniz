import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZE = 256;
const outDir = path.resolve(import.meta.dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });

// Color palette — Empório Muniz
const BG = [0x24, 0x4b, 0x36];      // #244B36 dark forest green
const BG_DARK = [0x1b, 0x39, 0x29]; // subtle bottom gradient
const OLIVE = [0x71, 0x86, 0x5a];   // #71865A olive accent
const CREAM = [0xf5, 0xf0, 0xe6];   // #F5F0E6 cream foreground

// Precompute RGBA buffer (256x256)
const pixels = Buffer.alloc(SIZE * SIZE * 4);

function setPixel(x, y, r, g, b, a = 255) {
  if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return;
  const idx = (y * SIZE + x) * 4;
  if (a >= 255) {
    pixels[idx] = r;
    pixels[idx + 1] = g;
    pixels[idx + 2] = b;
    pixels[idx + 3] = 255;
    return;
  }
  const srcA = a / 255;
  const dstA = pixels[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  pixels[idx] = Math.round((r * srcA + pixels[idx] * dstA * (1 - srcA)) / outA);
  pixels[idx + 1] = Math.round((g * srcA + pixels[idx + 1] * dstA * (1 - srcA)) / outA);
  pixels[idx + 2] = Math.round((b * srcA + pixels[idx + 2] * dstA * (1 - srcA)) / outA);
  pixels[idx + 3] = Math.round(outA * 255);
}

function roundedRectSdf(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function fillRectAA(x0, y0, x1, y1, color, radius = 0) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const hw = (x1 - x0) / 2;
  const hh = (y1 - y0) / 2;
  const minX = Math.max(0, Math.floor(x0 - 2));
  const maxX = Math.min(SIZE - 1, Math.ceil(x1 + 2));
  const minY = Math.max(0, Math.floor(y0 - 2));
  const maxY = Math.min(SIZE - 1, Math.ceil(y1 + 2));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = roundedRectSdf(x + 0.5, y + 0.5, cx, cy, hw, hh, radius);
      if (d <= 0.75) {
        const alpha = d <= -0.75 ? 255 : Math.round(((0.75 - d) / 1.5) * 255);
        setPixel(x, y, color[0], color[1], color[2], alpha);
      }
    }
  }
}

function fillSegmentAA(x1, y1, x2, y2, thickness, color) {
  const half = thickness / 2;
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - half - 2));
  const maxX = Math.min(SIZE - 1, Math.ceil(Math.max(x1, x2) + half + 2));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - half - 2));
  const maxY = Math.min(SIZE - 1, Math.ceil(Math.max(y1, y2) + half + 2));
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy || 1;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
      const d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)) - half;
      if (d <= 0.75) {
        const alpha = d <= -0.75 ? 255 : Math.round(((0.75 - d) / 1.5) * 255);
        setPixel(x, y, color[0], color[1], color[2], alpha);
      }
    }
  }
}

// 1. Rounded square background with subtle vertical gradient
for (let y = 0; y < SIZE; y++) {
  const t = y / (SIZE - 1);
  const r = Math.round(BG[0] * (1 - t) + BG_DARK[0] * t);
  const g = Math.round(BG[1] * (1 - t) + BG_DARK[1] * t);
  const b = Math.round(BG[2] * (1 - t) + BG_DARK[2] * t);
  for (let x = 0; x < SIZE; x++) {
    const d = roundedRectSdf(x + 0.5, y + 0.5, SIZE / 2, SIZE / 2, 118, 118, 52);
    if (d <= 0.75) {
      const alpha = d <= -0.75 ? 255 : Math.round(((0.75 - d) / 1.5) * 255);
      setPixel(x, y, r, g, b, alpha);
    }
  }
}

// 2. Subtle inner olive border frame
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const d = roundedRectSdf(x + 0.5, y + 0.5, SIZE / 2, SIZE / 2, 102, 102, 40);
    const ring = Math.abs(d) - 2.4;
    if (ring <= 0.75) {
      const alpha = ring <= -0.75 ? 190 : Math.round(((0.75 - ring) / 1.5) * 190);
      setPixel(x, y, OLIVE[0], OLIVE[1], OLIVE[2], alpha);
    }
  }
}

// 3. Minimalist leaf / olive emblem at top-center
for (let y = 36; y <= 76; y++) {
  for (let x = 104; x <= 152; x++) {
    const nx = (x + 0.5 - 128) / 20;
    const ny = (y + 0.5 - 56) / 12;
    const d = (Math.abs(nx) * 0.9 + Math.hypot(nx * 0.65, ny)) - 1.05;
    if (d <= 0.08) {
      const alpha = d <= -0.05 ? 255 : Math.round(((0.08 - d) / 0.13) * 255);
      setPixel(x, y, OLIVE[0], OLIVE[1], OLIVE[2], alpha);
    }
  }
}
fillSegmentAA(112, 56, 144, 56, 2.2, BG);

// 4. Stylized geometric monogram "EM" in warm cream (#F5F0E6)
// Letter "E"
fillRectAA(58, 92, 74, 178, CREAM, 3);
fillRectAA(58, 92, 114, 106, CREAM, 3);
fillRectAA(58, 128, 104, 142, CREAM, 3);
fillRectAA(58, 164, 114, 178, CREAM, 3);

// Letter "M"
fillRectAA(132, 92, 148, 178, CREAM, 3);
fillRectAA(182, 92, 198, 178, CREAM, 3);
fillSegmentAA(140, 100, 165, 148, 15, CREAM);
fillSegmentAA(190, 100, 165, 148, 15, CREAM);

// 5. Subtle accent underline in olive
fillRectAA(58, 194, 198, 200, OLIVE, 3);

// ---- Encode PNG ----
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const rawRows = Buffer.alloc(SIZE * (1 + SIZE * 4));
for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (1 + SIZE * 4);
  rawRows[rowStart] = 0; // filter: None
  pixels.copy(rawRows, rowStart + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // color type RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const idat = zlib.deflateSync(rawRows, { level: 9 });
const pngBuf = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', idat),
  pngChunk('IEND', Buffer.alloc(0)),
]);

fs.writeFileSync(path.join(outDir, 'icon.png'), pngBuf);

// ---- Encode ICO (Windows Vista+ PNG-in-ICO 256x256) ----
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // type: icon
icoHeader.writeUInt16LE(1, 4); // count: 1 image

const dirEntry = Buffer.alloc(16);
dirEntry[0] = 0; // 0 represents 256px
dirEntry[1] = 0; // 0 represents 256px
dirEntry[2] = 0; // color count
dirEntry[3] = 0; // reserved
dirEntry.writeUInt16LE(1, 4); // color planes
dirEntry.writeUInt16LE(32, 6); // bits per pixel
dirEntry.writeUInt32LE(pngBuf.length, 8); // size of image data
dirEntry.writeUInt32LE(22, 12); // offset (6 + 16)

const icoBuf = Buffer.concat([icoHeader, dirEntry, pngBuf]);
fs.writeFileSync(path.join(outDir, 'icon.ico'), icoBuf);

console.log(`Ícones gerados com sucesso: build/icon.png (${pngBuf.length} bytes), build/icon.ico (${icoBuf.length} bytes)`);
