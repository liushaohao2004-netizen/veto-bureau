import qrcode from 'qrcode-generator';

// Coordinates are export pixels. Align the printing area to the 1080 → 720 scale.
export const codeRight = 75;
export const codeLabelHeight = 42;
export const codeBottom = (tall: boolean) => tall ? 108 : 66;

export function receiptCode(ascii: string) {
  const level = ascii.length <= 240 ? 'M' : 'L';
  const qr = qrcode(0, level);
  qr.addData(ascii, 'Byte');
  qr.make();
  const count = qr.getModuleCount();
  // Never squeeze a dense request below three source pixels per module.
  const cell = Math.max(3, Math.round((256 - 10) / (count + 8)));
  const quiet = Math.ceil(Math.max(4 * cell + 5, (256 - count * cell) / 2) / 3) * 3;
  const edge = count * cell + 2 * quiet;
  // One subpath for each run of ink. No seam or per-module React nodes.
  let path = '';
  for (let row = 0; row < count; row++) {
    let col = 0;
    while (col < count) {
      const start = col++;
      if (!qr.isDark(row, start)) continue;
      while (col < count && qr.isDark(row, col)) col++;
      const width = (col - start) * cell;
      path += `M${quiet + start * cell} ${quiet + row * cell}h${width}v${cell}h-${width}Z`;
    }
  }
  return { edge, path, cell, quiet, level };
}
