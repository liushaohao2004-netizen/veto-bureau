import type { Channel } from '../db/types.ts';
import { crc32 } from './crc32.ts';

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const encoder = new TextEncoder();
const channels = ['XHS', 'KOL', 'TEST'] as const;
export type Sha256 = (text: string) => Promise<string>;

export function isChannel(channel: unknown): channel is Channel {
  return channels.some(name => channel === name);
}

function checksum(base: string) {
  const crc = crc32(encoder.encode(base));
  return [15, 10, 5, 0].map(shift => alphabet[(crc >>> shift) & 31]).join('');
}

// The issuer supplies exactly 120 random bits. The checksum only catches typos.
export function issueCode(channel: Channel, bytes: Uint8Array): string {
  if (!isChannel(channel) || bytes.length !== 15) throw new Error('赠码渠道或长度有误。');
  let body = '';
  let bits = 0;
  let buffer = 0;
  for (const byte of bytes) {
    buffer = buffer << 8 | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      body += alphabet[(buffer >>> bits) & 31];
    }
  }
  const check = checksum(channel + '-' + body);
  return [channel, ...body.match(/.{6}/g)!, check].join('-');
}

export async function digestCode(input: string, sha256: Sha256) {
  if (/[^a-zA-Z0-9\t-\r -]/.test(input)) return null;
  const compact = input.replace(/[\s-]/g, '').toUpperCase();
  const channel = compact.slice(0, -28);
  const body = compact.slice(-28, -4);
  const check = compact.slice(-4);
  if (!isChannel(channel) || [...body + check].some(char => !alphabet.includes(char))) return null;
  const base = channel + '-' + body;
  if (check !== checksum(base)) return null;
  const digest = (await sha256('veto-bureau/redeem/v1|' + base + '-' + check)).toLowerCase();
  return { channel, digest };
}
