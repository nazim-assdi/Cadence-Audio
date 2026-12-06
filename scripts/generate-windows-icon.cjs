const fs = require('node:fs');
const path = require('node:path');

const SIZE = 256;
const SUPERSAMPLE = 4;
const OUT = path.join(__dirname, '..', 'build', 'icon.ico');

const wave = [
  [30, 128], [66, 128], [76, 126], [84, 112], [91, 93], [98, 88],
  [107, 103], [116, 136], [126, 164], [135, 164], [144, 132],
  [151, 98], [158, 83], [165, 91], [174, 119], [182, 143],
  [190, 151], [198, 132], [208, 128], [226, 128],
];

function inRoundedTile(x, y, radius = 42) {
  const cx = x < radius ? radius : x > SIZE - radius ? SIZE - radius : x;
  const cy = y < radius ? radius : y > SIZE - radius ? SIZE - radius : y;
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function distanceToSegment(px, py, a, b) {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const length2 = vx * vx + vy * vy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * vx + (py - a[1]) * vy) / length2));
  return Math.hypot(px - (a[0] + t * vx), py - (a[1] + t * vy));
}

function isWave(x, y) {
  for (let i = 0; i < wave.length - 1; i += 1) {
    if (distanceToSegment(x, y, wave[i], wave[i + 1]) <= 6.4) return true;
  }
  return false;
}

function isRing(x, y) {
  const dx = x - 128;
  const dy = y - 128;
  const radius = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  return Math.abs(radius - 82) <= 8 && Math.abs(angle) > 0.72;
}

function mix(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function pixelColor(x, y, markCoverage, tileCoverage) {
  const t = Math.max(0, Math.min(1, (x + y) / (2 * SIZE)));
  const gold = [255, 226, 122];
  const orange = [244, 107, 8];
  const mark = [mix(gold[0], orange[0], t), mix(gold[1], orange[1], t), mix(gold[2], orange[2], t)];
  const bg = [13 + Math.round((y / SIZE) * 4), 14 + Math.round((y / SIZE) * 2), 17 + Math.round((y / SIZE) * 2)];
  const out = bg.map((v, i) => mix(v, mark[i], markCoverage));
  return [out[2], out[1], out[0], Math.round(tileCoverage * 255)];
}

const xor = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    let tileSamples = 0;
    let markSamples = 0;
    for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
      for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
        const px = x + (sx + 0.5) / SUPERSAMPLE;
        const py = y + (sy + 0.5) / SUPERSAMPLE;
        if (!inRoundedTile(px, py)) continue;
        tileSamples += 1;
        if (isRing(px, py) || isWave(px, py)) markSamples += 1;
      }
    }
    const tileCoverage = tileSamples / (SUPERSAMPLE * SUPERSAMPLE);
    const markCoverage = tileSamples === 0 ? 0 : markSamples / tileSamples;
    const color = pixelColor(x, y, markCoverage, tileCoverage);
    const offset = ((SIZE - 1 - y) * SIZE + x) * 4;
    xor[offset] = color[0];
    xor[offset + 1] = color[1];
    xor[offset + 2] = color[2];
    xor[offset + 3] = color[3];
  }
}

const maskStride = Math.ceil(SIZE / 32) * 4;
const andMask = Buffer.alloc(maskStride * SIZE, 0);
const imageBytes = xor.length + andMask.length;
const dibHeader = Buffer.alloc(40);
dibHeader.writeUInt32LE(40, 0);
dibHeader.writeInt32LE(SIZE, 4);
dibHeader.writeInt32LE(SIZE * 2, 8);
dibHeader.writeUInt16LE(1, 12);
dibHeader.writeUInt16LE(32, 14);
dibHeader.writeUInt32LE(0, 16);
dibHeader.writeUInt32LE(imageBytes, 20);
dibHeader.writeUInt32LE(0, 24);
dibHeader.writeUInt32LE(0, 28);
dibHeader.writeUInt32LE(0, 32);
dibHeader.writeUInt32LE(0, 36);

const dib = Buffer.concat([dibHeader, xor, andMask]);
const iconHeader = Buffer.alloc(6);
iconHeader.writeUInt16LE(0, 0);
iconHeader.writeUInt16LE(1, 2);
iconHeader.writeUInt16LE(1, 4);
const entry = Buffer.alloc(16);
entry.writeUInt8(0, 0);
entry.writeUInt8(0, 1);
entry.writeUInt8(0, 2);
entry.writeUInt8(0, 3);
entry.writeUInt16LE(1, 4);
entry.writeUInt16LE(32, 6);
entry.writeUInt32LE(dib.length, 8);
entry.writeUInt32LE(22, 12);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, Buffer.concat([iconHeader, entry, dib]));
process.stdout.write(`Generated ${OUT} (256x256, 32-bit DIB ICO)\\n`);
