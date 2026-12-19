import { strict as assert } from 'node:assert';
import test from 'node:test';
import { connect } from './connect.mjs';
import { createSlip, loadDemos, stampSlip, coolSlip, releaseDue } from '../src/db/slips.ts';
import { archiveRows, impulseBuckets, summarizeImpulse } from '../src/db/archive.ts';

const sample = { title: '周末的陶艺课', price_fen: 16800, category: 'hobby' };
const verdict = { decision: 'approved', comment: '带个杯子回来。', angle: -4, seal: 'standard' };
const day = Date.parse('2026-12-15T00:00:00+08:00');

test('只有本人的结案和冷静记录进入档案，按最近操作排序，出柜回到批阅台', async t => {
  const db = await connect(t);
  const [demo] = await loadDemos(db, day);
  await stampSlip(db, demo.id, verdict, day + 20);
  const first = await createSlip(db, sample, day);
  const second = await createSlip(db, sample, day);
  const third = await createSlip(db, sample, day);
  await createSlip(db, sample, day);
  await stampSlip(db, second.id, verdict, day + 30);
  await stampSlip(db, first.id, { ...verdict, decision:'vetoed' }, day + 50);
  await coolSlip(db, third.id, day + 80);
  const items = await db.getAllAsync(archiveRows);
  assert.deepEqual(items.map(row => row.id), [third.id, first.id, second.id]);
  assert.deepEqual(items.map(row => row.status), ['cooling', 'vetoed', 'approved']);
  assert.equal(items[0].due_ms, day + 80 + 172800000);
  await releaseDue(db, items[0].due_ms);
  assert.equal((await db.getAllAsync(archiveRows)).length, 2);
});

test('本人递交时刻按北京时间双小时聚合，真实样本不足 10 份不报峰值', async t => {
  const db = await connect(t);
  const [sampleSlip] = await loadDemos(db, day);
  await db.runAsync("UPDATE slips SET origin='guest' WHERE id=?", sampleSlip.id);
  const hour = 3600000;
  for (const offset of [-hour - 1, -hour, -1, 0, hour - 1, hour, 3 * hour, 5 * hour, 7 * hour]) {
    const slip = await createSlip(db, sample, day + offset);
    if (!offset) await stampSlip(db, slip.id, verdict, day + 10 * hour);
  }
  const before = summarizeImpulse(await db.getAllAsync(impulseBuckets));
  assert.equal(before.total, 9);
  assert.equal(before.peak, null);
  await createSlip(db, sample, day + 9 * hour);
  const after = summarizeImpulse(await db.getAllAsync(impulseBuckets));
  assert.equal(after.total, 10);
  assert.deepEqual(after.peak, { period: '23:00–01:00', count: 4, percent: 40, tied: false });
  assert.deepEqual(after.counts, [4, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1]);
});

test('并列时按固定顺序显示并标注，全天均匀时不虚报高峰', () => {
  const tied = summarizeImpulse([{slot: 10, count: 5}, {slot: 1, count: 5}, {slot: 2, count: 1}]);
  assert.deepEqual(tied.peak, { period: '01:00–03:00', count: 5, percent: 45.5, tied: true });
  const even = summarizeImpulse(Array.from({ length: 12 }, (_, slot) => ({ slot, count: 2 })));
  assert.equal(even.peak, null);
});
