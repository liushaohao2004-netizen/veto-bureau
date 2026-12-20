import { ed25519 } from '@noble/curves/ed25519.js';
import type { RedeemResult } from '../cloud/contracts.ts';
import { decodeBase64url } from '../domain/protocol.ts';

export type Outcome = RedeemResult['status'] | 'unavailable';

export interface BillingProvider {
  restore(): Promise<Outcome>;
  redeem(input: string): Promise<Outcome>;
  hasLifetime(): Promise<boolean>;
}

// There is no local code-to-grant path. Only a server proof for this account works offline.
export function verified(userId: string, signature: string | null, publicKey: string) {
  if (!signature) return false;
  try {
    const message = new TextEncoder().encode('veto-bureau:lifetime:v1:' + userId);
    return ed25519.verify(decodeBase64url(signature), message, decodeBase64url(publicKey), { zip215: false });
  } catch {
    return false;
  }
}
