import jpeg from 'jpeg-js';
import jsQR from 'jsqr';
import { parseQrOrText, type Message } from './protocol.ts';

export type ScanRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
  maxEdge: number;
};

export const scanFailure = '未识别到审批码，请确认图片完整，或改用手动记录';

// Give downsampled modules more pixels in the corner crop. Keep the fallback at its native scale.
export function scanSize({ x, y, width, height, maxEdge }: ScanRegion) {
  const scale = Math.min(x || y ? 2 : 1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function readApproval(bytes: Uint8Array) {
  const { width, height, data } = jpeg.decode(bytes, {
    useTArray: true,
    formatAsRGBA: true,
    maxResolutionInMP: 1.2,
    maxMemoryUsageInMB: 64,
  });
  const rgba = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
  const code = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
  return code ? parseQrOrText(code.data) : null;
}

export async function scanQrImage(
  width: number,
  height: number,
  prepare: (region: ScanRegion) => Promise<Uint8Array>,
): Promise<Message> {
  const x = Math.floor(width * 0.45);
  const y = Math.floor(height * 0.45);
  const regions = [
    { x, y, width: width - x, height: height - y, maxEdge: 900 },
    { x: 0, y: 0, width, height, maxEdge: 1080 },
  ];
  for (const region of regions) {
    try {
      const approval = readApproval(await prepare(region));
      if (approval) return approval;
    } catch {
      // A failed crop or unrelated / damaged QR must not prevent a full-frame scan.
    }
  }
  throw new Error(scanFailure);
}
