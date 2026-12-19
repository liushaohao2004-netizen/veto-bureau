import type { Slip } from '../db/types.ts';
import { convert } from './conversion.ts';

type VerdictFacts = Pick<Slip, 'origin' | 'status' | 'price_fen' | 'hourly_fen' | 'tea_fen'>;

export function verdictSubtitle(slip: VerdictFacts, showHours = false) {
  const veto = slip.status === 'vetoed';
  const { cups, hours } = convert(slip.price_fen, slip.hourly_fen, slip.tea_fen);
  if (!showHours || slip.origin === 'guest') {
    return (veto ? '够喝 ' : '相当于 ') + cups + ' 杯奶茶';
  }
  return veto ? '少加 ' + hours + ' 小时班' : '相当于工作 ' + hours + ' 小时';
}

export const verdictWidth = 1080;
type Dimensions = { width: number; height: number };
type PngOperations = {
  measure: (uri: string) => Promise<Dimensions>;
  resize: (uri: string, size: Dimensions) => Promise<string>;
  discard: (uri: string) => void;
};

// The caller owns the original capture and any successful result.
// A corrected copy which fails validation never leaves this function.
export async function exactVerdictPng(source: string, height: 1440 | 1920, png: PngOperations) {
  const target = { width: verdictWidth, height };
  function errorPixels(size: Dimensions) {
    return Math.max(Math.abs(size.width - target.width), Math.abs(size.height - target.height));
  }
  const mismatch = errorPixels(await png.measure(source));
  if (mismatch === 0) return source;
  if (!Number.isInteger(mismatch) || mismatch > 2) throw new Error('图片尺寸不符，请重试。');

  const copy = await png.resize(source, target);
  try {
    if (errorPixels(await png.measure(copy)) !== 0) throw new Error('图片尺寸校正失败，请重试。');
    return copy;
  } catch (error) {
    png.discard(copy);
    throw error;
  }
}
