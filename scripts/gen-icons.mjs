// node scripts/gen-icons.mjs · 使用本地主题色和手绘路径，不依赖字体或原生绘图库。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { light } from '../src/theme/tokens.ts';

const output = resolve(import.meta.dirname, '../assets/images');
const paper = Buffer.from(light.paper.slice(1), 'hex');
const seal = Buffer.from(light.vermilionSeal.slice(1), 'hex');
const size = 1024;
const samples = 4;
const stride = size * samples;
const lean = -11 * Math.PI / 180;

// 100 × 100 画布。每段为直线终点，或三次贝塞尔的两个控制点和终点。
function shape(ink, angle, start, ...segments) {
  const points = [start];
  for (const segment of segments) {
    if (segment.length === 2) {
      points.push(segment);
      continue;
    }
    const from = points.at(-1);
    for (let i = 1; i <= 32; i++) {
      const t = i / 32, u = 1 - t;
      points.push(from.map((v, j) =>
        u ** 3 * v + 3 * u * t * (u * segment[j] + t * segment[j + 2]) + t ** 3 * segment[j + 4]
      ));
    }
  }
  const c = Math.cos(angle), s = Math.sin(angle);
  // 以木柄下方为轴，让章垫左端刚贴近印泥。整体略上提，平衡底端的视觉重量。
  return { ink, points: points.map(([x, y]) => [
    (x - 50) * c - (y - 46) * s + 0.5, (x - 50) * s + (y - 46) * c - 6,
  ]) };
}

const artwork = [
  // 木柄、弧肩、章垫。在柄头阴刻人民币符号，章座右下留三笔斜排线。
  shape(1, lean, [51, 8], [36, 8, 29, 21, 35, 34], [39, 42, 42, 46, 41, 54],
    [28, 54], [20, 54, 15, 58, 15, 66], [15, 68], [15, 70, 16, 71, 18, 71],
    [85, 71], [87, 71, 88, 70, 88, 68], [88, 65], [88, 58, 82, 54, 76, 54],
    [62, 54], [61, 46, 65, 41, 69, 33], [74, 19, 66, 8, 51, 8]),
  shape(0, lean, [42.5, 20], [40.5, 17.8, 44, 15, 46, 17], [51.5, 23.5], [57, 17],
    [59, 15, 62, 17.8, 60.5, 20], [55.5, 26], [59, 26], [61.5, 26, 61.5, 29.4, 59, 29.4],
    [53.7, 29.4], [53.7, 31.7], [59, 31.7], [61.5, 31.7, 61.5, 35.1, 59, 35.1],
    [53.7, 35.1], [53.7, 39], [53.7, 42, 49.3, 42, 49.3, 39],
    [49.3, 35.1], [44, 35.1], [41.5, 35.1, 41.5, 31.7, 44, 31.7], [49.3, 31.7],
    [49.3, 29.4], [44, 29.4], [41.5, 29.4, 41.5, 26, 44, 26], [47.5, 26]),
  ...[63, 69, 75].map(x => shape(0, lean, [x, 65], [x + 3.4, 59.7], [x + 4.6, 58, x + 7, 59, x + 5.8, 61],
    [x + 2.4, 66.3], [x + 1.2, 68.2, x - 1, 67, x, 65])),
  shape(1, lean, [19, 74], [84, 74], [84, 78], [84, 79.6, 83, 80, 82, 80],
    [21, 80], [19, 80, 19, 79, 19, 78]),

  // 横向印泥与落章时跳起的两笔墨点。
  shape(1, 0, [20, 88.5], [33, 88, 68, 88.5, 80, 88.5], [85, 88.5, 85, 95.5, 80, 95.5],
    [20, 95.5], [15, 95.5, 15, 88.5, 20, 88.5]),
  shape(1, 0, [10, 49], [8, 46, 12, 43, 14, 46], [20, 54], [22, 57, 19, 59, 17, 57]),
  shape(1, 0, [8, 65], [5, 64, 6, 60, 10, 61], [15, 63], [18, 64, 17, 68, 14, 67]),
];

function render(scale, opaque) {
  const mask = new Uint8Array(stride * stride);
  for (const { ink, points } of artwork) {
    const rows = new Map();
    const polygon = points.map(point => point.map(v => stride * (0.5 + v * scale / 100)));
    for (let i = 0; i < polygon.length; i++) {
      const [x0, y0] = polygon[i], [x1, y1] = polygon[(i + 1) % polygon.length];
      for (let y = Math.ceil(Math.min(y0, y1) - 0.5); y + 0.5 < Math.max(y0, y1); y++) {
        if (!rows.has(y)) rows.set(y, []);
        rows.get(y).push(x0 + (x1 - x0) * (y + 0.5 - y0) / (y1 - y0));
      }
    }
    for (const [y, xs] of rows) {
      xs.sort((a, b) => a - b);
      for (let i = 0; i < xs.length; i += 2) {
        mask.fill(ink, y * stride + Math.round(xs[i]), y * stride + Math.round(xs[i + 1]));
      }
    }
  }

  // PNG 每行第一个字节为滤镜编号 0。透明图的颜色通道保持朱砂，消除缩放时的暗边。
  const pixels = Buffer.alloc(size * (size * (opaque ? 3 : 4) + 1));
  let pos = 0;
  for (let y = 0; y < stride; y += samples) {
    pos++;
    for (let x = 0; x < stride; x += samples) {
      let hits = 0;
      for (let j = 0; j < samples; j++) {
        const start = (y + j) * stride + x;
        for (let i = 0; i < samples; i++) hits += mask[start + i];
      }
      const a = hits / samples ** 2;
      for (let c = 0; c < 3; c++) pixels[pos++] = opaque ? Math.round(seal[c] * a + paper[c] * (1 - a)) : seal[c];
      if (!opaque) pixels[pos++] = Math.round(a * 255);
    }
  }
  return pixels;
}

function chunk(name, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(name, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function writeIcon(name, scale, opaque = false) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = opaque ? 2 : 6;
  writeFileSync(join(output, name), Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(render(scale, opaque), { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]));
}

mkdirSync(output, { recursive: true });
const radius = Math.max(...artwork.flatMap(path => path.points.map(([x, y]) => Math.hypot(x, y))));
writeIcon('icon.png', 0.86, true);
// 108 dp 图层中的 66 dp 安全圆。启动画面也保留系统圆形裁切所需的边距。
writeIcon('android-icon-foreground.png', 27 / radius);
writeIcon('splash-icon.png', 33 / radius);
