import type { SQLiteDatabase } from 'expo-sqlite';

export const tcbPreview = process.env.EXPO_PUBLIC_TCB_PREVIEW === '1';

// Clearing a trial ledger must not affect the normal account, outbox or private photos.
export const storage = tcbPreview
  ? { database: 'veto-bureau-tcb.db', credential: 'bureau.session.v2.tcb', photos: 'products-tcb' }
  : { database: 'veto-bureau.db', credential: 'bureau.session.v2', photos: 'products' };

export function connection(url: string, pinnedKey: string | undefined, development: boolean) {
  if (!tcbPreview) return { url, pinnedKey, development };
  return { url: /^[\w-]{43}$/.test(pinnedKey ?? '') ? url : '', pinnedKey, development: false };
}

// A single query keeps the CloudBase database active for a 5-minute billing interval.
// Watch outgoing deliveries briefly. Incoming invitations still refresh on foreground or pull.
export function createPoller(db: SQLiteDatabase, tcbRelease = false) {
  let ticks = 0;
  let until = 0;
  return {
    start(now = Date.now()) { until = now + 60_000; },
    async next(now = Date.now()) {
      if (!tcbPreview && !tcbRelease) return ++ticks % 3 === 0 ? 'full' : 'approvals';
      if (now >= until) return null;
      const pending = await db.getFirstAsync(
        `SELECT 1 FROM slips WHERE origin='own' AND sync_state IN ('queued','waiting')
           AND cloud_user_id=(SELECT user_id FROM account) LIMIT 1`,
      );
      return pending ? 'approvals' : null;
    },
  };
}
