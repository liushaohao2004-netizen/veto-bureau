import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSource } from '../scripts/check-ui.mjs';

test('源码拦截两种渠道的签名赠码和旧赠码，报告只给出位置', () => {
  const path = 'src/fixture.ts';
  const body = 'Aa9-_'.repeat(23) + 'AAA';
  for (const prefix of ['KOL-2-', 'XHS-2-']) {
    assert.deepEqual(checkSource(path, prefix + body), [path + ' 第 1 行 含明文赠码']);
    assert.deepEqual(checkSource(path, prefix + body.slice(0, 117)), []);
  }
  assert.deepEqual(checkSource(path, 'TEST-' + 'ABCDEF-'.repeat(4) + 'AAAA'), [path + ' 第 1 行 含明文赠码']);
  assert.deepEqual(checkSource(path, 'DS2' + '-ABCDEF'.repeat(4)), [path + ' 第 1 行 含明文赠码']);
  assert.equal(checkSource('src/cloud/context.tsx', "const image = 'http://127.0.0.1:8787'").length, 1);
});
