// Dependency-free PNG icon generator (rounded square + pipeline motif).
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
mkdirSync(outDir, { recursive: true });

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function inRoundedRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  const dx = x - cx,
    dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// Draw at 128 then downscale with box average.
function draw(baseSize) {
  const img = Buffer.alloc(baseSize * baseSize * 4);
  const S = baseSize;
  const rr = S * 0.19; // corner radius
  const grad = (t) => {
    // #2b8cff -> #0b4fc8
    const r = Math.round(0x2b + (0x0b - 0x2b) * t);
    const g = Math.round(0x8c + (0x4f - 0x8c) * t);
    const b = Math.round(0xff + (0xc8 - 0xff) * t);
    return [r, g, b];
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      if (!inRoundedRect(x + 0.5, y + 0.5, 0, 0, S - 1, S - 1, rr)) continue;
      const [r, g, b] = grad(y / S);
      img[idx] = r;
      img[idx + 1] = g;
      img[idx + 2] = b;
      img[idx + 3] = 255;
    }
  }
  // Pipeline motif: three rounded vertical bars + a dot (check).
  const barW = S * 0.13;
  const gap = S * 0.155;
  const x0 = S * 0.2;
  const heights = [S * 0.3, S * 0.46, S * 0.62];
  for (let i = 0; i < 3; i++) {
    const bx = x0 + i * (barW + gap);
    const by = S * 0.72 - heights[i];
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const idx = (y * S + x) * 4;
        if (img[idx + 3] === 0) continue;
        if (inRoundedRect(x + 0.5, y + 0.5, bx, by, bx + barW, S * 0.72, barW * 0.45)) {
          img[idx] = 255;
          img[idx + 1] = 255;
          img[idx + 2] = 255;
          img[idx + 3] = 235;
        }
      }
    }
  }
  return img;
}

function downscale(src, from, to) {
  const scale = from / to;
  const dst = Buffer.alloc(to * to * 4);
  for (let y = 0; y < to; y++) {
    for (let x = 0; x < to; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        n = 0;
      const x0 = Math.floor(x * scale),
        y0 = Math.floor(y * scale);
      const x1 = Math.min(from, Math.ceil((x + 1) * scale));
      const y1 = Math.min(from, Math.ceil((y + 1) * scale));
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const idx = (sy * from + sx) * 4;
          const al = src[idx + 3];
          r += src[idx] * al;
          g += src[idx + 1] * al;
          b += src[idx + 2] * al;
          a += al;
          n++;
        }
      }
      const idx = (y * to + x) * 4;
      if (a > 0) {
        dst[idx] = Math.round(r / a);
        dst[idx + 1] = Math.round(g / a);
        dst[idx + 2] = Math.round(b / a);
        dst[idx + 3] = Math.round(a / n);
      }
    }
  }
  return dst;
}

const hi = draw(128);
for (const size of [128, 48, 32, 16]) {
  const img = size === 128 ? hi : downscale(hi, 128, size);
  writeFileSync(join(outDir, `icon${size}.png`), encodePng(size, size, img));
}
console.log("icons written to", outDir);
