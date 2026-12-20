import jpeg from 'jpeg-js';
import { codeRight, codeBottom, codeLabelHeight, receiptCode } from '../src/domain/receiptCode.ts';
import { scanQrImage, scanSize } from '../src/domain/qrScan.ts';
import { dark, light } from '../src/theme/tokens.ts';

// Rasterize the very same SVG ink runs used for sharing, including the printed margins.
export function documentImage(payload, theme, height = 1440) {
  const width = 1080;
  const data = new Uint8Array(width * height * 4);
  function rect(x, y, w, h, color) {
    const row = Buffer.alloc(w * 4, Buffer.from(color.slice(1) + 'ff', 'hex'));
    for (let i = 0; i < h; i++) data.set(row, 4 * ((y + i) * width + x));
  }
  rect(0, 0, width, height, theme.sticker);
  rect(76, 150, 928, 8, theme.vermilionSeal);
  rect(76, 163, 928, 3, theme.vermilionSeal);
  rect(76, 310, 422, 64, theme.ink);
  rect(76, 636, 550, 84, theme.ink);
  rect(76, height - 480, 928, 3, theme.hairline);
  for (let i = 0; i < 4; i++) rect(76, height - 405 + 50 * i, 510 - i * 57, 22, theme.secondary);
  if (payload) {
    const { path, edge } = receiptCode(payload);
    const left = width - codeRight - edge;
    const top = height - codeBottom(height === 1920) - codeLabelHeight - edge;
    rect(left, top, edge, edge, light.sticker);
    rect(left + 2, top + 2, edge - 4, edge - 4, light.secondary);
    rect(left + 4, top + 4, edge - 8, edge - 8, light.sticker);
    for (const [, x, y, w, h] of path.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)h-\d+Z/g)) {
      rect(left + Number(x), top + Number(y), Number(w), Number(h), dark.paper);
    }
    rect(left + 60, top + edge + 10, edge - 120, 18, theme.secondary);
  }
  return { data, width, height };
}

// Pixel-centred bilinear sampling for both the chat thumbnail and Expo's crop/resize adapter.
function resize(image, region, size) {
  const { width, height } = size;
  const data = new Uint8ClampedArray(width * height * 4);
  const stride = image.width * 4;
  const src = image.data;
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, (y + 0.5) * region.height / height - 0.5);
    const dy = sy - Math.floor(sy);
    const top = (region.y + Math.floor(sy)) * stride;
    const bottom = Math.min(top + stride, (region.y + region.height - 1) * stride);
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, (x + 0.5) * region.width / width - 0.5);
      const dx = sx - Math.floor(sx);
      const left = (region.x + Math.floor(sx)) * 4;
      const right = Math.min(left + 4, (region.x + region.width - 1) * 4);
      const i = (y * width + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const a = src[top + left + ch] * (1 - dx) + src[top + right + ch] * dx;
        const b = src[bottom + left + ch] * (1 - dx) + src[bottom + right + ch] * dx;
        data[i + ch] = a * (1 - dy) + b * dy;
      }
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

export function compressed(original) {
  const image = jpeg.decode(jpeg.encode(original, 65).data, { useTArray: true });
  return resize(image, { ...image, x: 0, y: 0 }, { width: 720, height: image.height * 2 / 3 });
}

export function readImage(image, passes = []) {
  return scanQrImage(image.width, image.height, async region => {
    passes.push(region);
    return jpeg.encode(resize(image, region, scanSize(region)), 96).data;
  });
}
