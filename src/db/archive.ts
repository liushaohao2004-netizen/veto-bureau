import type { Slip } from './types.ts';

export type PendingSlip = Pick<Slip, 'id' | 'title' | 'price_fen'>;

export const pendingRows = `
  SELECT id, title, price_fen FROM slips
  WHERE origin='own' AND status='pending'
  ORDER BY created_ms DESC, id`;

export type ArchiveSlip = Pick<Slip, 'id' | 'title' | 'category' | 'image_path' | 'price_fen' | 'due_ms'> & {
  status: Exclude<Slip['status'], 'pending'>;
  event_ms: number;
};

export const archiveRows = `
  SELECT id, title, category, image_path, price_fen, status, due_ms,
         COALESCE(decided_ms, cooled_ms) AS event_ms
  FROM slips WHERE origin='own' AND status IN ('approved','vetoed','cooling')
  ORDER BY event_ms DESC, id`;

export interface Bucket { slot: number; count: number }

// Shift UTC to Beijing, then align the first two-hour bucket with 23:00.
// Keep the grouping in SQLite so only 12 numbers cross the native bridge.
export const impulseBuckets = `
  SELECT ((created_ms / 3600000 + 8 + 1) % 24) / 2 AS slot, COUNT(*) AS count
  FROM slips WHERE origin='own' GROUP BY slot`;

export const minSamples = 10;
const hour = (h: number) => String(h % 24).padStart(2, '0') + ':00';

export function summarizeImpulse(buckets: Bucket[]) {
  const counts = Array<number>(12).fill(0);
  for (const { slot, count } of buckets) counts[slot] = count;
  const total = counts.reduce((sum, n) => sum + n, 0);
  const count = Math.max(...counts);
  const first = counts.indexOf(count);
  const start = first * 2 + 23;
  const peak = total < minSamples || counts.every(n => n === count) ? null : {
    period: hour(start) + '–' + hour(start + 2),
    count,
    percent: Math.round(1000 * count / total) / 10,
    tied: counts.lastIndexOf(count) !== first,
  };
  return { total, peak, counts };
}
