import type { SQLiteDatabase } from 'expo-sqlite';
import { ed25519 } from '@noble/curves/ed25519.js';
import type { Redemption } from '../db/types.ts';
import { writeTransaction } from '../db/transaction.ts';
import { decodeBase64url } from '../domain/protocol.ts';
import { digestCode, type Sha256 } from '../domain/redemption.ts';
import { giftInputLimit, giftMessage, parseSignedGift } from '../domain/signedGift.ts';

export type Outcome = 'granted' | 'already_used' | 'invalid' | 'pending'
  | 'cancelled' | 'unavailable' | 'failed';

export interface BillingProvider {
  offer(): Promise<{ sku: 'lifetime'; priceFen: number; currency: 'CNY' } | null>;
  purchase(sku: 'lifetime'): Promise<Outcome>;
  restore(): Promise<Outcome>;
  redeem(input: string): Promise<Outcome>;
  hasLifetime(): Promise<boolean>;
}

type Proof = Omit<Redemption, 'redeemed_ms'>;
type Grant = Omit<Proof, 'signature'>;
type Catalog = { issued: readonly Grant[]; testing?: readonly Grant[]; publicKey?: string };

function bundled(): Catalog {
  if (typeof __DEV__ === 'undefined') return { issued: [] };
  const issued = require('./issued.json');
  const { publicKey } = require('./issuer.json');
  // Keep the dependency itself inside Metro's development-only branch.
  if (__DEV__) return { issued, publicKey, testing: require('./testing.json') };
  return { issued, publicKey };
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

  // A refresh still reads SQLite. Reuse only an identical, previously verified proof.
  let lastProof: Proof | undefined;
  function valid({ digest, channel, campaign, signature }: Proof): boolean {
    if (signature === null) {
      const grant = allowed.get(digest);
      return grant?.channel === channel && grant.campaign === campaign;
    }
    if (!catalog.publicKey || (channel !== 'XHS' && channel !== 'KOL')
      || !/^[A-Za-z0-9_-]{12}$/.test(campaign) || !/^[a-f0-9]{64}$/.test(digest)) return false;
    if (lastProof?.signature === signature && lastProof.digest === digest
      && lastProof.channel === channel && lastProof.campaign === campaign) return true;
    try {
      if (!ed25519.verify(decodeBase64url(signature), giftMessage({ channel, campaign, digest }),
        decodeBase64url(catalog.publicKey), { zip215: false })) return false;
      lastProof = { digest, channel, campaign, signature };
      return true;
    } catch {
      return false;
    }
  }

  async function hasLifetime() {
    const records = await db.getAllAsync<Redemption>('SELECT * FROM redemptions');
    return records.some(row => Number.isSafeInteger(row.redeemed_ms) && row.redeemed_ms > 0 && valid(row));
  }

  async function readGift(input: string): Promise<Proof | null> {
    if (input.length > giftInputLimit) return null;
    const signed = await parseSignedGift(input, sha256);
    if (signed) return valid(signed) ? signed : null;
    const code = await digestCode(input, sha256);
    if (!code) return null;
    const grant = allowed.get(code.digest);
    return grant?.channel === code.channel ? { ...grant, signature: null } : null;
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
        const code = await readGift(input);
        if (!code) return 'invalid';
        const result = await writeTransaction(db, tx => tx.runAsync(
          `INSERT INTO redemptions(digest,channel,campaign,redeemed_ms,signature) VALUES(?,?,?,?,?)
           ON CONFLICT(digest) DO UPDATE SET channel=excluded.channel, campaign=excluded.campaign,
             redeemed_ms=excluded.redeemed_ms, signature=excluded.signature
           WHERE channel<>excluded.channel OR campaign<>excluded.campaign
             OR signature IS NOT excluded.signature OR redeemed_ms NOT BETWEEN 1 AND 9007199254740991`,
          code.digest, code.channel, code.campaign, Date.now(), code.signature,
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
