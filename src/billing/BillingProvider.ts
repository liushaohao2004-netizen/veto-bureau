import type { SQLiteDatabase } from 'expo-sqlite';
import type { Redemption } from '../db/types.ts';
import { writeTransaction } from '../db/transaction.ts';
import { digestCode, type Sha256 } from '../domain/redemption.ts';

export type Outcome = 'granted' | 'already_used' | 'invalid' | 'pending'
  | 'cancelled' | 'unavailable' | 'failed';

export interface BillingProvider {
  offer(): Promise<{ sku: 'lifetime'; priceFen: number; currency: 'CNY' } | null>;
  purchase(sku: 'lifetime'): Promise<Outcome>;
  restore(): Promise<Outcome>;
  redeem(input: string): Promise<Outcome>;
  hasLifetime(): Promise<boolean>;
}

type Grant = Omit<Redemption, 'redeemed_ms'>;
type Catalog = { issued: readonly Grant[]; testing?: readonly Grant[] };

function bundled(): Catalog {
  if (typeof __DEV__ === 'undefined') return { issued: [] };
  const issued = require('./issued.json');
  // Keep the dependency itself inside Metro's development-only branch.
  if (__DEV__) return { issued, testing: require('./testing.json') };
  return { issued };
}

export function createBillingProvider(
  db: SQLiteDatabase, sha256: Sha256, catalog: Catalog = bundled(),
): BillingProvider {
  const allowed = new Map<string, Grant>();
  for (const grant of catalog.issued) {
    if (grant.channel === 'XHS' || grant.channel === 'KOL') allowed.set(grant.digest, grant);
  }
  if (typeof __DEV__ === 'undefined' || __DEV__) {
    for (const grant of catalog.testing ?? []) {
      if (grant.channel === 'TEST') allowed.set(grant.digest, grant);
    }
  }

  async function hasLifetime() {
    const records = await db.getAllAsync<Redemption>('SELECT * FROM redemptions');
    return records.some(({ digest, channel, campaign, redeemed_ms }) => {
      const grant = allowed.get(digest);
      return grant?.channel === channel && grant.campaign === campaign
        && Number.isSafeInteger(redeemed_ms) && redeemed_ms > 0;
    });
  }

  return {
    async offer() { return null; },
    async purchase() { return 'unavailable'; },
    async restore() {
      try {
        return await hasLifetime() ? 'granted' : 'unavailable';
      } catch {
        return 'failed';
      }
    },
    async redeem(input) {
      try {
        const code = await digestCode(input, sha256);
        if (!code) return 'invalid';
        const grant = allowed.get(code.digest);
        if (!grant || grant.channel !== code.channel) return 'invalid';
        const result = await writeTransaction(db, tx => tx.runAsync(
          'INSERT INTO redemptions(digest,channel,campaign,redeemed_ms) VALUES(?,?,?,?) ON CONFLICT(digest) DO NOTHING',
          code.digest, code.channel, grant.campaign, Date.now(),
        ));
        if (!result.changes) return 'already_used';
        return await hasLifetime() ? 'granted' : 'failed';
      } catch {
        // Never attach user input to error messages or logs.
        return 'failed';
      }
    },
    hasLifetime,
  };
}
