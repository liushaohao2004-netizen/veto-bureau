import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { createApp } from '../server/src/app.ts';
import { issueCodes } from '../server/src/codes.ts';
import { openDatabase } from '../server/src/db.ts';
import { verified } from '../src/billing/BillingProvider.ts';
import { createCloudClient } from '../src/cloud/client.ts';
import { createPoller, storage } from '../src/cloud/preview.ts';
import { readAccount, readFriends } from '../src/db/cloud.ts';
import { readSummary } from '../src/db/summary.ts';
import { connect } from './connect.mjs';

async function upgradeDevice(t, paid = true) {
  const db = await connect(t);
  const before = openDatabase(':memory:');
  const after = openDatabase(':memory:');
  t.after(() => { before.close(); after.close(); });
  const oldPair = generateKeyPairSync('ed25519');
  const newPair = generateKeyPairSync('ed25519');
  const source = createApp(before, oldPair.privateKey);
  const target = createApp(after, newPair.privateKey);
  const upgrade = {
    sourceApi: 'https://old.test', targetApi: 'https://new.test/bureau',
    sourceKey: oldPair.publicKey.export({ format: 'jwk' }).x,
    targetKey: newPair.publicKey.export({ format: 'jwk' }).x,
  };
  let stored;
  const secure = {
    read: async () => structuredClone(stored),
    write: async session => { stored = structuredClone(session); },
    clear: async () => { stored = null; },
  };
  const previous = createCloudClient(db, {
    url: upgrade.sourceApi, pinnedKey: upgrade.sourceKey, secure,
    fetch: (url, init) => source.request(url, init),
  });
  await previous.sync();
  if (paid) {
    const [code] = issueCodes(before, { count: 1, campaign: 'test', channel: 'GIFT' });
    await previous.billing.redeem(code);
  }
  const original = await secure.read();
  const account = await readAccount(db);
  const requests = [];
  function copy() {
    for (const table of ['users', 'friendships', 'approvals', 'entitlements']) {
      for (const row of before.prepare('SELECT * FROM ' + table).all()) {
        after.prepare('INSERT INTO ' + table + ' VALUES (' + Object.keys(row).map(() => '?').join(',') + ')')
          .run(...Object.values(row));
      }
    }
  }
  function next(patch = {}) {
    return createCloudClient(db, {
      url: upgrade.targetApi, pinnedKey: upgrade.targetKey, upgrade, secure,
      fetch: async (url, init) => {
        assert.ok(url.startsWith(upgrade.targetApi + '/v1/'));
        assert.ok(init.headers.Authorization === 'Bearer ' + original.token);
        const path = url.slice(upgrade.targetApi.length);
        requests.push(path);
        return target.request(path, init);
      },
      ...patch,
    });
  }
  return { db, previous, next, original, originalAccount: account, secure, copy, requests, upgrade, source, target };
}

test('旧版离线凭证仅对明确授权的地址与公钥组合有效，任何其他环境都不发送旧令牌', async t => {
  const { db, next, original, secure, upgrade } = await upgradeDevice(t);
  assert.ok(await next().billing.hasLifetime());
  let sends = 0;
  for (const patch of [
    { upgrade: undefined }, { url: 'https://new.test/other' }, { url: 'https://new.test/bureau-more' },
    { pinnedKey: undefined }, { pinnedKey: upgrade.sourceKey },
    { upgrade: { ...upgrade, sourceKey: upgrade.targetKey } },
    { upgrade: { ...upgrade, sourceApi: 'https://old.test/other' } },
  ]) {
    const wrong = next({ ...patch, fetch: async () => { sends++; } });
    assert.equal(await wrong.billing.hasLifetime(), false);
    await assert.rejects(wrong.sync(), /恢复/);
  }
  await secure.write({ ...original, user_id: 'other' });
  const swapped = next({ fetch: async () => { sends++; } });
  assert.equal(await swapped.billing.hasLifetime(), false);
  await assert.rejects(swapped.sync(), /恢复/);
  assert.equal(sends, 0);
  await secure.write(original);
  await db.runAsync("UPDATE account SET signature='forged'");
  assert.equal(await next().billing.hasLifetime(), false);
});

test('迁移先查本人编制，断网、401、错工号、错公钥、漏权益或伪签均保留旧会话并可重试', async t => {
  const { db, next, original, secure, upgrade, originalAccount, requests, copy } = await upgradeDevice(t);
  const paid = { user_id: original.user_id, public_key: upgrade.targetKey, lifetime: true, signature: 'bad' };
  for (const fetch of [
    async () => { throw new Error('offline'); },
    async () => Response.json({ error: 'missing' }, { status: 401 }),
    async () => Response.json({ ...paid, user_id: 'someone else', lifetime: false, signature: null }),
    async () => Response.json({ ...paid, public_key: upgrade.sourceKey, signature: originalAccount.signature }),
    async () => Response.json({ ...paid, lifetime: false, signature: null }),
    async () => Response.json(paid),
  ]) {
    let checked = false;
    const trial = next({ fetch: (url, init) => {
      checked = url === upgrade.targetApi + '/v1/entitlements' && init.method === 'GET';
      return fetch();
    } });
    await assert.rejects(trial.sync());
    assert.ok(checked);
    assert.ok(JSON.stringify(await secure.read()) === JSON.stringify(original));
    assert.ok((await readAccount(db)).signature === originalAccount.signature);
    assert.equal(await trial.billing.hasLifetime(), true);
  }
  copy();
  await next().sync();
  const upgraded = await secure.read();
  assert.equal(requests[0], '/v1/entitlements');
  assert.ok(upgraded.endpoint === upgrade.targetApi && upgraded.public_key === upgrade.targetKey);
  assert.ok(upgraded.token === original.token && upgraded.user_id === original.user_id);
  assert.ok(verified(original.user_id, (await readAccount(db)).signature, upgrade.targetKey));
  assert.ok(await next({ upgrade: undefined }).billing.hasLifetime());
});

test('SQLite 已写新签名、SecureStore 写入中断时仍能离线使用，重启后自动完成', async t => {
  const { db, next, original, secure, copy, upgrade } = await upgradeDevice(t);
  copy();
  const broken = next({ secure: { ...secure, write: async () => { throw new Error('interrupted'); } } });
  await assert.rejects(broken.sync(), /interrupted/);
  assert.ok((await secure.read()).endpoint === original.endpoint);
  assert.ok(verified(original.user_id, (await readAccount(db)).signature, upgrade.targetKey));
  assert.ok(await next().billing.hasLifetime());
  await next().sync();
  assert.ok((await secure.read()).endpoint === upgrade.targetApi);
  assert.ok(await next().billing.hasLifetime());
});

test('旧工号未核验前不发出积压折子，迁移保留朋友备注、来折、照片和双游标，回执只入账一次', async t => {
  const { db, previous, source, target, original, next, copy, requests } = await upgradeDevice(t);
  const peer = await (await source.request('/v1/auth/bootstrap', { method: 'POST' })).json();
  async function post(app, path, body) {
    const reply = await app.request('/v1/' + path, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + peer.token },
    });
    assert.equal(reply.status, 200);
    return reply.json();
  }
  await previous.request(peer.code, '代批');
  const [pending] = (await readFriends(db)).outgoing;
  await post(source, 'friends/' + pending.id + '/accept', {});
  await previous.remark(pending.id, '出纳');
  const [friend] = (await readFriends(db)).friends;
  const draft = { title: '耳机', price_fen: 8300, reason: '听歌', category: 'tech' };
  await post(source, 'approvals', { ...draft, client_slip_id: 'inbox1', friend_user_id: original.user_id, created_ms: 1 });
  const outgoing = await previous.send({ ...draft, image_path: 'old.jpg' }, friend, null);
  await previous.sync();
  const { sync_cursor, inbox_cursor } = await readAccount(db);
  assert.ok(sync_cursor && inbox_cursor);
  const sent = await db.getFirstAsync('SELECT * FROM slips WHERE id=?', outgoing.id);
  const received = await db.getFirstAsync("SELECT * FROM slips WHERE origin='guest'");
  const queued = await next().send({ ...draft, title: '墨水' }, friend, null);
  await assert.rejects(next().sync(), /原工号/);
  assert.deepEqual(requests, ['/v1/entitlements']);
  assert.equal((await db.getFirstAsync('SELECT sync_state FROM slips WHERE id=?', queued.id)).sync_state, 'queued');
  copy();
  await post(target, 'approvals/' + sent.cloud_id + '/decide', {
    decision: 'vetoed', seal: 'round', angle_deg: -2, comment: '已有一副', decided_ms: Date.now(),
  });
  const receipts = [];
  const upgraded = next({ onSettled: slip => receipts.push(slip) });
  await upgraded.sync();
  await upgraded.sync();
  assert.ok(requests.includes('/v1/approvals/sync?since=' + sync_cursor));
  assert.ok(requests.includes('/v1/approvals/inbox?since=' + inbox_cursor));
  assert.equal(requests.filter(path => path === '/v1/approvals').length, 1);
  assert.deepEqual((await readFriends(db)).friends, [friend]);
  assert.deepEqual(await db.getFirstAsync("SELECT * FROM slips WHERE origin='guest'"), received);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].vault_id, sent.vault_id);
  assert.equal(receipts[0].image_path, 'old.jpg');
  assert.equal((await readSummary(db)).saved, draft.price_fen);
});

test('免费工号迁移只接受同一用户与腾讯云固定公钥，不能凭旧环境冒名', async t => {
  const { original, next, upgrade, secure, copy } = await upgradeDevice(t, false);
  const free = { user_id: original.user_id, public_key: upgrade.targetKey, lifetime: false, signature: null };
  for (const data of [{ ...free, user_id: 'other' }, { ...free, public_key: upgrade.sourceKey }]) {
    await assert.rejects(next({ fetch: async () => Response.json(data) }).sync(), /权益/);
    assert.ok((await secure.read()).endpoint === original.endpoint);
  }
  copy();
  await next().sync();
  assert.ok((await secure.read()).endpoint === upgrade.targetApi);
  assert.equal(await next().billing.hasLifetime(), false);
});

test('腾讯云正式包保留原账本、会话和照片，空闲停轮询，仅在等批复时短时同步', async t => {
  assert.deepEqual(storage, { database: 'veto-bureau.db', credential: 'bureau.session.v2', photos: 'products' });
  const { db, previous, source, copy, next } = await upgradeDevice(t, false);
  const peer = await (await source.request('/v1/auth/bootstrap', { method: 'POST' })).json();
  await previous.request(peer.code, '');
  const [invite] = (await readFriends(db)).outgoing;
  const accepted = await source.request('/v1/friends/' + invite.id + '/accept', {
    method: 'POST', headers: { Authorization: 'Bearer ' + peer.token },
  });
  assert.equal(accepted.status, 200);
  copy();
  const upgraded = next();
  await upgraded.sync();
  const poll = createPoller(db, true);
  poll.start(0);
  assert.equal(await poll.next(5000), null);
  await upgraded.send({ title: '墨水', price_fen: 2700, reason: '', category: 'hobby' },
    (await readFriends(db)).friends[0], null);
  poll.start(10000);
  assert.equal(await poll.next(15000), 'approvals');
  await upgraded.sync(false);
  assert.equal(await poll.next(65000), 'approvals');
  assert.equal(await poll.next(70000), null);
});
