// Genera los iconos PNG del botón (documento con líneas tachadas en negro).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(join(root, 'assets'), { recursive: true });

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = buf => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size) {
  const s = size / 32; // diseño en una rejilla de 32×32
  const px = new Uint8Array(size * size * 4);
  const set = (x, y, [r, g, b, a]) => {
    const i = (y * size + x) * 4;
    const A = a / 255;
    const inv = 1 - A;
    px[i] = Math.round(r * A + px[i] * inv);
    px[i + 1] = Math.round(g * A + px[i + 1] * inv);
    px[i + 2] = Math.round(b * A + px[i + 2] * inv);
    px[i + 3] = Math.min(255, Math.round(a + px[i + 3] * inv));
  };
  // Rectángulo redondeado con suavizado por muestreo 4×4.
  const rrect = (x0, y0, x1, y1, r, color) => {
    for (let y = Math.floor(y0 * s); y < Math.ceil(y1 * s); y++) {
      for (let x = Math.floor(x0 * s); x < Math.ceil(x1 * s); x++) {
        let hit = 0;
        for (let sy = 0; sy < 4; sy++) {
          for (let sx = 0; sx < 4; sx++) {
            const u = (x + (sx + 0.5) / 4) / s;
            const v = (y + (sy + 0.5) / 4) / s;
            if (u < x0 || u > x1 || v < y0 || v > y1) continue;
            const cx = Math.min(Math.max(u, x0 + r), x1 - r);
            const cy = Math.min(Math.max(v, y0 + r), y1 - r);
            if ((u - cx) ** 2 + (v - cy) ** 2 <= r * r) hit++;
          }
        }
        if (hit && x >= 0 && y >= 0 && x < size && y < size) set(x, y, [color[0], color[1], color[2], Math.round((color[3] * hit) / 16)]);
      }
    }
  };
  rrect(5, 2, 27, 30, 2.5, [15, 108, 189, 255]); // hoja azul
  rrect(7.5, 4.5, 24.5, 27.5, 1.2, [255, 255, 255, 255]); // papel
  const bars = [
    [10, 8, 22, false],
    [10, 12, 19, true],
    [10, 16, 22, false],
    [10, 20, 17, true],
    [10, 24, 21, false],
  ];
  for (const [x0, y, x1, redacted] of bars) {
    if (redacted) rrect(x0, y - 1.3, x1, y + 1.3, 0.6, [31, 35, 40, 255]);
    else rrect(x0, y - 0.55, x1, y + 0.55, 0.5, [140, 150, 160, 255]);
  }
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    Buffer.from(px.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 20, 24, 32, 40, 48, 64, 80, 128]) writeFileSync(join(root, 'assets', `icon-${size}.png`), png(size));
console.log('Iconos generados en assets/');
