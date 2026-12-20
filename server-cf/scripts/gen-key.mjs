import { randomBytes } from 'node:crypto';
import { fstatSync } from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';

// Reserve stdout for Wrangler's stdin. Never print private material to a terminal or a file.
if (process.argv.length !== 3 || process.argv[2] !== '--pipe' || process.stdout.isTTY || fstatSync(1).isFile()) {
  console.error('请在 server-cf 下执行以下命令，公钥会显示在终端，私钥仅传给 Wrangler。');
  console.error('node scripts/gen-key.mjs --pipe | npx wrangler secret put ENTITLEMENT_SIGNING_SEED');
  if (process.argv.length > 2) process.exitCode = 1;
} else {
  const seed = randomBytes(32);
  const x = Buffer.from(ed25519.getPublicKey(seed)).toString('base64url');
  console.error('EXPO_PUBLIC_ENTITLEMENT_KEY=' + x);
  process.stdout.write(seed.toString('base64url') + '\n');
}
