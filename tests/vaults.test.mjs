import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from './connect.mjs';
import { createVault, archiveVault, createSlip, reassignSlipVault, stampSlip } from '../src/db/slips.ts';
import { vaultBalances, vaultEntries, progressPercent } from '../src/db/vaults.ts';

test('心愿总览含零入账罐，全部按时间列出本人驳回和归档罐，当前罐只列自己的入账', async t => {
  const db = await connect(t);
  const draft = { title: '帆布包', price_fen: 2900, category: 'wear' };
  async function record(decision, time) {
    const slip = await createSlip(db, draft, time);
    return stampSlip(db, slip.id, { decision, comment: '', angle: 0 }, time + 1);
  }
  const archived = await createVault(db, '唱片机', 10000, false, 1);
  const first = await record('vetoed', 2);
  const trip = await createVault(db, '旅行', 10000, true, 4);
  await archiveVault(db, archived.id, 5);
  const last = await record('vetoed', 6);
  await record('approved', 8);
  await createVault(db, '新相机', 50000, true, 10);
  const totals = await db.getAllAsync(vaultBalances);
  assert.deepEqual(totals.map(v => [v.name, v.total]), [['新相机', 0], ['旅行', 2900], ['唱片机', 2900]]);
  const entries = (id, limit = 16) => db.getAllAsync(vaultEntries, id, id, limit);
  const all = await entries(null);
  assert.deepEqual(all.map(v => [v.id, v.vault_name, v.archived_ms]),
    [[last.id, '旅行', null], [first.id, '唱片机', 5]]);
  assert.deepEqual(await entries(trip.id), [all[0]]);
  assert.deepEqual(await entries(null, 1), [all[0]]);
  assert.deepEqual(await entries(totals[0].id), []);

  await reassignSlipVault(db, first.id, trip.id);
  const updated = await db.getAllAsync(vaultBalances);
  assert.deepEqual(updated.map(v => progressPercent(v.total, v.target_fen)), [0, 58, 0]);
  assert.deepEqual(await entries(null), await entries(trip.id));
  assert.deepEqual((await entries(null)).map(v => [v.id, v.vault_name, v.archived_ms]),
    [[last.id, '旅行', null], [first.id, '旅行', null]]);
});

test('进度按分计算，未达标不显示满格，超过目标仍以满格呈现', () => {
  assert.equal(progressPercent(0, 100), 0);
  assert.equal(progressPercent(29, 100), 29);
  assert.equal(progressPercent(99999, 100000), 99);
  assert.equal(progressPercent(100000, 100000), 100);
  assert.equal(progressPercent(120000, 100000), 100);
});
