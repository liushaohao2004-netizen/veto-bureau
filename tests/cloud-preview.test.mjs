import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloudClient } from '../src/cloud/client.ts';
import { applyApprovals, queueApproval, queuedApprovals, saveAccount, saveFriends } from '../src/db/cloud.ts';
import { createSlip } from '../src/db/slips.ts';
import { connect } from './connect.mjs';

async function settings(flag) {
  const original = process.env.EXPO_PUBLIC_TCB_PREVIEW;
  try {
    if (flag === undefined) delete process.env.EXPO_PUBLIC_TCB_PREVIEW;
    else process.env.EXPO_PUBLIC_TCB_PREVIEW = flag;
    return await import('../src/cloud/preview.ts?mode=' + String(flag));
  } finally {
    if (original === undefined) delete process.env.EXPO_PUBLIC_TCB_PREVIEW;
    else process.env.EXPO_PUBLIC_TCB_PREVIEW = original;
  }
}

test('腾讯云联调独立保存账本、会话和商品图，默认保留旧版原路径', async () => {
  const normal = await settings(undefined);
  assert.deepEqual(normal.storage, {
    database: 'veto-bureau.db', credential: 'bureau.session.v2', photos: 'products',
  });
  assert.deepEqual((await settings('0')).storage, normal.storage);
  const preview = await settings('1');
  for (const name of Object.keys(normal.storage)) {
    assert.ok(preview.storage[name]);
    assert.notEqual(preview.storage[name], normal.storage[name]);
  }
});

test('联调必须配置 HTTPS 与验签公钥，缺省不能退回 USB 开发库', async t => {
  const db = await connect(t);
  const preview = await settings('1');
  const normal = await settings(undefined);
  const usb = 'http://127.0.0.1:8787';
  const url = 'https://preview.example/veto';
  const key = 'a'.repeat(43);
  const configured = options => createCloudClient(db, options).configured;
  assert.equal(configured(preview.connection(usb, key, true)), false);
  assert.equal(configured(preview.connection(url, undefined, true)), false);
  assert.equal(configured(preview.connection(url, 'invalid', true)), false);
  assert.equal(configured(preview.connection(url, key, true)), true);
  assert.equal(configured(normal.connection(usb, undefined, true)), true);
  assert.equal(configured(normal.connection(usb, undefined, false)), false);
});

test('腾讯云联调仅对本人待发和待回传的折子轮询一分钟，结案立即停止', async t => {
  const db = await connect(t);
  const me = { user_id: 'a', code: 'DS-AAAAAA', nickname: '甲', avatar: 'sage' };
  const friend = { user_id: 'b', code: 'DS-BBBBBB', nickname: '乙', avatar: 'clay',
    id: 'ab', remark: '', message: '' };
  const draft = { title: '茶', price_fen: 1200, category: 'food', reason: '' };
  await saveAccount(db, me);
  await saveFriends(db, me.user_id, { friends: [friend], incoming: [], outgoing: [] });
  await createSlip(db, draft);
  const preview = await settings('1');
  const poll = preview.createPoller(db);
  poll.start(0);
  assert.equal(await poll.next(5000), null);
  await queueApproval(db, me.user_id, draft, friend, null);
  const [queued] = await queuedApprovals(db, me.user_id);
  poll.start(5000);
  assert.equal(await poll.next(10000), 'approvals');
  const pending = { ...queued, sender_id: me.user_id, sender_name: me.nickname, cloud_id: '1',
    status: 'pending', updated_ms: 1 };
  await applyApprovals(db, me.user_id, [pending], 'sync');
  assert.equal(await poll.next(60000), 'approvals');
  assert.equal(await poll.next(70000), null);
  poll.start(71000);
  assert.equal(await poll.next(76000), 'approvals');
  await applyApprovals(db, me.user_id, [{
    ...pending, status: 'vetoed', decided_ms: Date.now(), updated_ms: 2, seal: 'round', angle_deg: 1, comment: '',
  }], 'sync');
  assert.equal(await poll.next(81000), null);
});

test('默认环境持续检查收发列表，每三轮完整同步一次', async t => {
  const normal = await settings(undefined);
  const poll = normal.createPoller(await connect(t));
  poll.start(0);
  const results = [];
  for (let step = 1; step <= 24; step++) results.push(await poll.next(step * 5000));
  assert.deepEqual(results, Array(8).fill(['approvals', 'approvals', 'full']).flat());
});
