import type { SQLiteDatabase } from 'expo-sqlite';
import { monthBounds } from '../domain/conversion.ts';
import type { Settings } from './types';

export interface Summary extends Settings {
  intercepted: number;
  pending: number;
  cooling: number;
  approved: number;
  vetoed: number;
  vault_name: string | null;
  goal: number | null;
  saved: number;
  next_due: number | null;
}

export async function readSummary(db: SQLiteDatabase, now = Date.now()) {
  const { start, end } = monthBounds(now);

  if (typeof __DEV__ !== 'undefined' && !__DEV__) {
    await db.runAsync("DELETE FROM slips WHERE origin='demo'");
  }
  await db.runAsync(
    "UPDATE slips SET status='pending', cooled_ms=NULL WHERE status='cooling' AND due_ms<=?",
    now,
  );
  const result = await db.getFirstAsync<Summary>(
    `SELECT s.*, v.name AS vault_name, v.target_fen AS goal,
       (SELECT MIN(due_ms) FROM slips WHERE status='cooling') AS next_due,
       (SELECT COALESCE(SUM(price_fen),0) FROM savings
         WHERE decided_ms>=? AND decided_ms<?) AS intercepted,
       (SELECT COALESCE(SUM(price_fen),0) FROM savings WHERE vault_id=v.id) AS saved,
       (SELECT COUNT(*) FROM slips WHERE origin='own' AND status='pending') AS pending,
       (SELECT COUNT(*) FROM slips WHERE origin='own' AND status='cooling') AS cooling,
       (SELECT COUNT(*) FROM slips WHERE origin='own' AND status='approved') AS approved,
       (SELECT COUNT(*) FROM savings) AS vetoed
     FROM settings s LEFT JOIN vaults v ON v.id=s.active_vault_id WHERE s.id=1`,
    start, end,
  );
  if (!result) throw new Error('找不到本机设置');
  return result;
}
