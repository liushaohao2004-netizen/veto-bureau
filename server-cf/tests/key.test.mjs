import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import test from 'node:test';

test('生成器只通过显式管道交付种子，公钥是对应的 Ed25519 JWK x', () => {
  const run = (...args) => spawnSync(process.execPath, ['scripts/gen-key.mjs', ...args], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8',
  });
  const help = run();
  assert.equal(help.status, 0);
  assert.equal(help.stdout, '');
  assert.match(help.stderr, /wrangler secret put ENTITLEMENT_SIGNING_SEED/);
  const result = run('--pipe');
  assert.equal(result.status, 0);
  const seed = result.stdout.trim();
  assert.ok(/^[\w-]{43}$/.test(seed) && !result.stderr.includes(seed));
  const raw = Buffer.from(seed, 'base64url');
  assert.equal(raw.length, 32);
  // RFC 8410 PKCS#8 wrapper, verified independently with Node's Ed25519 provider.
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), raw]),
    format: 'der', type: 'pkcs8' });
  const { x } = createPublicKey(key).export({ format: 'jwk' });
  assert.ok(result.stderr.includes('EXPO_PUBLIC_ENTITLEMENT_KEY=' + x));
  assert.ok(run('--pipe').stdout !== result.stdout);
});
