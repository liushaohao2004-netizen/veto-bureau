import type { Redemption } from '../db/types.ts';
import type { Sha256 } from './redemption.ts';

export const giftInputLimit = 192;
type Proof = Omit<Redemption, 'redeemed_ms'>;

// The serial stays with the recipient. A stored proof has no redeemable serial.
export function giftDigest(token: string, sha256: Sha256) {
  return sha256('veto-bureau/redeem/v2|' + token);
}

export function giftMessage({ channel, campaign, digest }: Omit<Proof, 'signature'>) {
  return new TextEncoder().encode(['veto-bureau/lifetime/v2', channel, campaign, digest].join('|'));
}

export async function parseSignedGift(input: string, sha256: Sha256): Promise<Proof | null> {
  if (input.length > giftInputLimit) return null;
  const match = /^(XHS|KOL)-2-([A-Za-z0-9_-]{32})([A-Za-z0-9_-]{86})$/.exec(input.replace(/[ \t\r\n]/g, ''));
  if (!match) return null;
  const [, channel, token, signature] = match;
  if ((channel !== 'XHS' && channel !== 'KOL') || !token || !signature) return null;
  return { channel, campaign: token.slice(0, 12), digest: await giftDigest(token, sha256), signature };
}
