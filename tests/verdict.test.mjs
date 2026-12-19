import assert from 'node:assert/strict';
import test from 'node:test';
import { exactVerdictPng, verdictSubtitle } from '../src/domain/verdict.ts';

function fixture(width, height, corrected) {
  const calls = [];
  const files = new Map([['capture', { width, height }]]);
  return {
    calls,
    async measure(uri) {
      calls.push(['read', uri]);
      return files.get(uri);
    },
    async resize(uri, size) {
      calls.push(['resize', uri, size]);
      files.set('corrected', corrected ?? size);
      return 'corrected';
    },
    discard(uri) { calls.push(['discard', uri]); },
  };
}

test('已是目标尺寸的两种批复单直接使用原图，不再编码', async () => {
  for (const height of [1440, 1920]) {
    const ops = fixture(1080, height);
    assert.equal(await exactVerdictPng('capture', height, ops), 'capture');
    assert.deepEqual(ops.calls, [['read', 'capture']]);
  }
});

test('非整数密度引起的横纵任一方向 1–2 像素偏差只修一次，回读修正图', async () => {
  for (const height of [1440, 1920]) {
    for (const dx of [-2, -1, 0, 1, 2]) for (const dy of [-2, -1, 0, 1, 2]) {
      if (!dx && !dy) continue;
      const ops = fixture(1080 + dx, height + dy);
      assert.equal(await exactVerdictPng('capture', height, ops), 'corrected');
      assert.deepEqual(ops.calls, [
        ['read', 'capture'], ['resize', 'capture', { width: 1080, height }], ['read', 'corrected'],
      ]);
    }
  }
});

test('严重错位不修图，校正后尺寸仍错或回读失败时清理副本', async () => {
  for (const size of [[1077, 1440], [1080, 1443], [1440, 1080], [0, 0]]) {
    const ops = fixture(...size);
    await assert.rejects(exactVerdictPng('capture', 1440, ops), /尺寸/);
    assert.deepEqual(ops.calls, [['read', 'capture']]);
  }
  const ops = fixture(1081, 1920, { width: 1080, height: 1919 });
  await assert.rejects(exactVerdictPng('capture', 1920, ops), /尺寸/);
  assert.deepEqual(ops.calls.at(-1), ['discard', 'corrected']);
  const broken = fixture(1081, 1440);
  const read = broken.measure;
  broken.measure = async uri => {
    if (uri === 'corrected') throw new Error('回读失败');
    return read(uri);
  };
  await assert.rejects(exactVerdictPng('capture', 1440, broken), /回读失败/);
  assert.deepEqual(broken.calls.at(-1), ['discard', 'corrected']);
});

test('批复与请示默认按递交时的奶茶单价换算，工时只随主动展示出现', () => {
  const slip = { price_fen: 29900, hourly_fen: 5000, tea_fen: 1800, status: 'vetoed', origin: 'own' };
  assert.equal(verdictSubtitle(slip), '够喝 16.6 杯奶茶');
  assert.equal(verdictSubtitle({ ...slip, hourly_fen: 8500 }), '够喝 16.6 杯奶茶');
  assert.equal(verdictSubtitle(slip, true), '少加 6.0 小时班');
  for (const status of ['approved', 'pending']) {
    assert.equal(verdictSubtitle({ ...slip, status }), '相当于 16.6 杯奶茶');
    assert.equal(verdictSubtitle({ ...slip, status }, true), '相当于工作 6.0 小时');
  }
  assert.equal(verdictSubtitle({ ...slip, tea_fen: 1000 }), '够喝 29.9 杯奶茶');
  assert.equal(verdictSubtitle({ ...slip, origin: 'guest' }, true), '够喝 16.6 杯奶茶');
});
