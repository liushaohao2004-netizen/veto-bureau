import test from 'node:test';
import assert from 'node:assert/strict';
import { officers, categories, chooseComment } from '../src/domain/officers.ts';
import { categoryCodes } from '../src/domain/protocol.ts';

const sample = {
  id: '填申请的第七天',
  price_fen: 29900,
  hourly_fen: 5000,
  category: 'home',
  created_ms: Date.parse('2026-03-04T01:00:00+08:00'),
};

test('四名审批官对同一批折子稳定选句，每次都避开最近三句', () => {
  assert.deepEqual(Object.values(officers), ['冷静会计官', '毒舌闺蜜', '十年后的你', '佛系哲学家']);
  assert.deepEqual(Object.keys(categories), categoryCodes);
  for (const officer of Object.keys(officers)) {
    const recent = [];
    for (let index = 0; index < 10; index++) {
      const comment = chooseComment(sample, officer, recent);
      assert.equal(comment, chooseComment({ ...sample }, officer, [...recent]));
      assert.ok(!recent.slice(0, 3).includes(comment));
      recent.unshift(comment);
    }
  }
});

test('价格、工时、北京时间、品类和连批方向各有专用句，至少 64 条可以命中', () => {
  const all = new Set();
  function pool(who, patch, streak = 0) {
    const lines = new Set();
    for (let id = 0; id < 100; id++) {
      const line = chooseComment({ ...sample, id: String(id), ...patch }, who, [], streak);
      assert.match(line, /[一-龥]/);
      assert.ok(line.length <= 120);
      lines.add(line);
      all.add(line);
    }
    return lines;
  }
  for (const name of Object.keys(officers)) {
    const middle = pool(name, {});
    const day = pool(name, { created_ms: sample.created_ms + 2 * 3600000 });
    assert.ok(middle.difference(day).size >= 1);
    for (const patch of [
      { price_fen: 2000, hourly_fen: 400 }, { price_fen: 250000, hourly_fen: 50000 },
      { hourly_fen: 30000 }, { hourly_fen: 1000 },
      ...categoryCodes.slice(1).map(category => ({ category })),
    ]) {
      assert.ok(pool(name, patch).difference(middle).size > 0);
    }
    const vetoes = pool(name, {}, 3);
    const approvals = pool(name, {}, -3);
    assert.ok(vetoes.difference(middle).difference(approvals).size > 0);
    assert.ok(approvals.difference(middle).difference(vetoes).size > 0);
  }
  assert.ok(all.size >= 64);
});

test('可用时优先自定义语料，移除近期重复后恢复内置句', () => {
  const phrase = '今天也想早下班';
  assert.equal(chooseComment(sample, 'sage', [], 0, [phrase]), phrase);
  const fallback = chooseComment(sample, 'sage', [phrase], 0, [phrase, '   ', '断\n行', '字'.repeat(121)]);
  assert.equal(fallback, chooseComment(sample, 'sage', [phrase]));
});
