import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { createApp } from '../server/src/app.ts';
import { issueCodes } from '../server/src/codes.ts';
import { openDatabase } from '../server/src/db.ts';
import { createCloudClient } from '../src/cloud/client.ts';
import { readAccount, readFriends } from '../src/db/cloud.ts';
import { coolSlip, createSlip, createVault, updateSlip } from '../src/db/slips.ts';
import { readSummary } from '../src/db/summary.ts';
import { connect } from './connect.mjs';

function bureau(t) {
  const server = openDatabase(':memory:');
  t.after(() => server.close());
  const app = createApp(server, generateKeyPairSync('ed25519').privateKey);
  async function device() {
    const db = await connect(t);
    let secret = null;
    const recovered = [], receipts = [], sent = [];
    const state = { offline: false, loseReply: false };
    const options = {
      url: 'https://bureau.test',
      secure: {
        read: async () => secret,
        write: async value => { secret = value; },
        clear: async () => { secret = null; },
      },
      fetch: async (url, init) => {
        if (state.offline) throw new TypeError('offline');
        if (url.endsWith('/approvals')) sent.push(JSON.parse(init.body));
        const result = await app.request(url, init);
        if (url.endsWith('/approvals') && state.loseReply) throw new TypeError('broken pipe');
        return result;
      },
      onRecovery: value => recovered.push(value),
      onSettled: row => receipts.push(row),
    };
    const client = createCloudClient(db, options);
    await client.sync();
    return { client, state, db, recovered, receipts, sent, options, me: await readAccount(db) };
  }
  return { server, device };
}

test('两台设备断网、丢失送达回执后仍只发一份，裁决回写一次且只上传白名单字段', async t => {
  const { device } = bureau(t);
  const a = await device(), b = await device();
  assert.equal(a.recovered.length, 1);
  await a.client.rename('阿栗');
  assert.equal((await b.client.lookup(a.me.code)).nickname, '阿栗');
  await a.client.request(b.me.code, '搭个伙');
  await b.client.sync();
  const [invite] = (await readFriends(b.db)).incoming;
  await b.client.respond(invite.id, 'accept');
  await a.client.sync();
  await a.client.remark(invite.id, '小豆');
  const [friend] = (await readFriends(a.db)).friends;
  assert.equal(friend.remark, '小豆');
  a.state.offline = true;
  const slip = await a.client.send({
    title: '一壶茶', price_fen: 1288, category: 'food', reason: '下午茶', image_path: 'private.jpg',
    hourly_fen: 123, target_fen: 999,
  }, friend, null);
  const row = () => a.db.getFirstAsync('SELECT * FROM slips WHERE id=?', slip.id);
  await assert.rejects(a.client.sync(), /联网|网络|连接/);
  assert.equal((await row()).sync_state, 'queued');
  a.state.offline = false;
  a.state.loseReply = true;
  await assert.rejects(a.client.sync());
  assert.equal((await row()).sync_state, 'queued');
  a.state.loseReply = false;
  await a.client.sync();
  assert.equal((await row()).sync_state, 'waiting');
  assert.deepEqual(Object.keys(a.sent[0]).sort(), ['category', 'client_slip_id', 'created_ms',
    'friend_user_id', 'photo_data_url', 'price_fen', 'reason', 'title']);
  assert.equal(a.sent[0].photo_data_url, null);
  await b.client.sync();
  const [guest, ...others] = await b.db.getAllAsync("SELECT * FROM slips WHERE origin='guest'");
  assert.equal(others.length, 0);
  assert.equal(guest.cloud_id, (await row()).cloud_id);
  const decision = { decision: 'vetoed', seal: 'round', comment: '家里还有', angle_deg: -7, decided_ms: Date.now() };
  b.state.offline = true;
  await assert.rejects(b.client.decide(guest, decision));
  assert.equal((await b.db.getFirstAsync('SELECT status FROM slips')).status, 'pending');
  b.state.offline = false;
  await b.client.decide(guest, decision);
  await Promise.all([a.client.sync(), a.client.sync()]);
  const closed = await row();
  assert.deepEqual([closed.status, closed.seal, closed.angle_deg, closed.comment], ['vetoed', 'round', -7, '家里还有']);
  assert.equal((await readSummary(a.db)).saved, 1288);
  assert.equal((await readSummary(b.db)).saved, 0);
  assert.equal(a.receipts.length, 1);
});

test('冷静折编辑后断网转交，重连只发一份，批复按新价计入递交时的心愿罐', async t => {
  const { device } = bureau(t);
  const a = await device(), b = await device();
  await a.client.request(b.me.code, '');
  await b.client.sync();
  const [invite] = (await readFriends(b.db)).incoming;
  await b.client.respond(invite.id, 'accept');
  await a.client.sync();
  const [friend] = (await readFriends(a.db)).friends;
  const original = await createSlip(a.db, { title: '墨水', price_fen: 3200, category: 'hobby', image_path: 'ink.jpg' });
  await coolSlip(a.db, original.id);
  await updateSlip(a.db, original.id, { title: '蓝墨水', price_fen: 2700 });
  await createVault(a.db, '其他心愿', 100000, true);
  a.state.offline = true;
  const queued = await a.client.sendExisting(original.id, friend, 'data:image/jpeg;base64,/9j/2Q==');
  assert.equal(queued.id, original.id);
  assert.equal(queued.sync_state, 'queued');
  await assert.rejects(a.client.sync(false), /网络/);
  a.state.offline = false;
  await a.client.sync(false);
  await b.client.sync(false);
  const guest = await b.db.getFirstAsync('SELECT * FROM slips');
  assert.equal(guest.guest_client_id, original.id);
  assert.equal(guest.title, '蓝墨水');
  assert.equal(guest.image_path, null);
  assert.equal(guest.photo_data_url, 'data:image/jpeg;base64,/9j/2Q==');
  await b.client.decide(guest, { decision: 'vetoed', seal: 'round', comment: '', angle_deg: 1, decided_ms: Date.now() });
  await a.client.sync(false);
  assert.equal(a.sent.length, 1);
  assert.equal((await a.db.getFirstAsync('SELECT COUNT(*) AS n FROM slips')).n, 1);
  const row = await a.db.getFirstAsync('SELECT * FROM savings');
  assert.deepEqual([row.slip_id, row.vault_id, row.price_fen], [original.id, original.vault_id, 2700]);
  assert.equal((await readSummary(a.db)).saved, 0);
});

test('离线期间解除好友，未送达的折子转回单机，已送达的仍能结案', async t => {
  const { device } = bureau(t);
  const a = await device(), b = await device();
  await a.client.request(b.me.code, '');
  await b.client.sync();
  const [invite] = (await readFriends(b.db)).incoming;
  await b.client.respond(invite.id, 'accept');
  await a.client.sync();
  const [friend] = (await readFriends(a.db)).friends;
  const draft = { title: '伞', category: 'other', price_fen: 123 };
  const sent = await a.client.send(draft, friend, null);
  await a.client.sync();
  const queued = await a.client.send(draft, friend, null);
  await b.client.respond(invite.id, 'remove');
  await b.client.sync();
  const guest = await b.db.getFirstAsync('SELECT * FROM slips');
  await b.client.decide(guest, {
    decision: 'approved', comment: '下雨啦', seal: 'standard', angle_deg: 2, decided_ms: Date.now(),
  });
  await assert.rejects(a.client.sync(), /已转回本机/);
  const local = await a.db.getFirstAsync('SELECT * FROM slips WHERE id=?', queued.id);
  assert.deepEqual([local.method, local.sync_state, local.status], ['local', null, 'pending']);
  assert.equal(a.receipts[0].id, sent.id);
  assert.equal(a.receipts[0].status, 'approved');
  assert.equal((await readSummary(a.db)).saved, 0);
  assert.equal((await readFriends(a.db)).friends.length, 0);
});

test('更换服务地址或固定公钥时不提交原令牌，也不借用原服务的离线授权', async t => {
  const { device, server } = bureau(t);
  const a = await device();
  const [code] = issueCodes(server, { count: 1, campaign: 'demo', channel: 'KOL' });
  assert.equal(await a.client.billing.redeem(code), 'granted');
  let requests = 0;
  for (const patch of [{ url: 'https://different.test' }, { pinnedKey: 'different' }]) {
    const client = createCloudClient(a.db, {
      ...a.options, ...patch, fetch: async () => { requests++; },
    });
    assert.equal(await client.billing.hasLifetime(), false);
    await assert.rejects(client.sync(), /恢复/);
  }
  assert.equal(requests, 0);
});

test('账号签名离线可验，伪造和跨账号凭证无效，换机后旧令牌失效', async t => {
  const { server, device } = bureau(t);
  const a = await device(), b = await device();
  const [code] = issueCodes(server, { count: 1, campaign: 'test', channel: 'GIFT' });
  assert.equal(await a.client.billing.redeem(code), 'granted');
  assert.equal(await a.client.billing.redeem(code), 'already_owned');
  assert.equal(await b.client.billing.redeem(code), 'code_used_by_other');
  a.state.offline = true;
  const offline = createCloudClient(a.db, a.options);
  assert.equal(await offline.billing.hasLifetime(), true);
  await assert.rejects(offline.billing.restore());
  const { signature } = await readAccount(a.db);
  await b.db.runAsync('UPDATE account SET signature=?', signature);
  assert.equal(await b.client.billing.hasLifetime(), false);
  await a.db.runAsync('UPDATE account SET signature=?', 'forged');
  assert.equal(await offline.billing.hasLifetime(), false);
  a.state.offline = false;
  assert.equal(await a.client.billing.restore(), 'granted');
  await a.client.rotateRecovery();
  await assert.rejects(b.client.recover(a.recovered[0]));
  await b.client.recover(a.recovered[1]);
  assert.equal((await readAccount(b.db)).user_id, a.me.user_id);
  assert.equal(await b.client.billing.hasLifetime(), true);
  await assert.rejects(a.client.sync(), /恢复/);
  assert.equal(await a.client.billing.hasLifetime(), false);
});

test('未配置地址或正式版明文地址不会联网，旧静态赠码记录不能开通权益', async t => {
  const db = await connect(t);
  await db.runAsync("INSERT INTO redemptions VALUES(?, 'XHS', 'legacy', 1, NULL)", 'a'.repeat(64));
  let attempts = 0;
  for (const url of ['', 'http://bureau.test']) {
    const client = createCloudClient(db, {
      url, secure: { read: async () => null }, fetch: async () => { attempts++; },
    });
    assert.equal(client.configured, false);
    await assert.rejects(client.sync());
    assert.equal(await client.billing.hasLifetime(), false);
  }
  assert.equal(attempts, 0);
});
