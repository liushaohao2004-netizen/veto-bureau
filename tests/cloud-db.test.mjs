import { strict as assert } from 'node:assert';
import test from 'node:test';
import { connect } from './connect.mjs';
import * as cloud from '../src/db/cloud.ts';
import * as store from '../src/db/slips.ts';
import { clearData, exportBackup, importBackup } from '../src/db/backup.ts';
import { readSummary } from '../src/db/summary.ts';

const a = { user_id: 'alice', code: '111111', nickname: '阿梨', avatar: 'peach' };
const b = { user_id: 'bob', code: '222222', nickname: '小周', avatar: 'leaf' };
const friend = { ...b, id: 'ab', remark: '周同学', message: '互相监督' };
const friends = { friends: [friend], incoming: [], outgoing: [] };
const draft = { title: '华夫饼机', category: 'home', price_fen: 29900, reason: '做早饭' };
const photo = 'data:image/jpeg;base64,/9j/2Q==';
const stamp = { decision: 'approved', angle: -2, seal: 'round', comment: '需要就买。' };

async function connected(t) {
  const db = await connect(t);
  await cloud.saveAccount(db, a);
  await cloud.saveFriends(db, a.user_id, friends);
  return db;
}

test('只保存公开资料和签名，重登同号保留缓存，换号拒绝旧账号迟到的写入', async t => {
  const db = await connected(t);
  await cloud.setSignature(db, a.user_id, 'proof');
  const renamed = { ...a, nickname: '梨子' };
  await cloud.saveAccount(db, { ...renamed, token: 'local-only', recovery_code: 'not-portable' });
  assert.deepEqual({ ...await cloud.readAccount(db) }, { ...renamed, inbox_cursor: 0, sync_cursor: 0, signature: 'proof' });
  assert.deepEqual(await cloud.readFriends(db), friends);
  assert.doesNotMatch(JSON.stringify(await db.getAllAsync('SELECT * FROM account')), /token|recovery_code/);
  await cloud.saveAccount(db, b);
  await assert.rejects(cloud.saveFriends(db, a.user_id, friends), /账号/);
  await assert.rejects(cloud.setSignature(db, a.user_id, 'proof'), /账号/);
  assert.deepEqual(await cloud.readFriends(db), { friends: [], incoming: [], outgoing: [] });
  assert.equal((await cloud.readAccount(db)).signature, null);
  await cloud.clearAccount(db);
  assert.equal(await cloud.readAccount(db), null);
});

test('离线入队只发白名单，重试复用同一编号，等候期间拒绝自行盖章和口令', async t => {
  const db = await connected(t);
  const local = await cloud.queueApproval(db, a.user_id, { ...draft, image_path: 'private.jpg' }, friend, photo);
  assert.equal(local.sync_state, 'queued');
  assert.equal(local.friend_id, b.user_id);
  assert.equal(local.friend_name, '周同学');
  assert.equal(local.method, 'remote');
  const queued = await cloud.queuedApprovals(db, a.user_id);
  assert.deepEqual(queued.map(row => ({ ...row })), [{
    ...draft, client_slip_id: local.id, friend_user_id: b.user_id, photo_data_url: photo,
    created_ms: local.created_ms,
  }]);
  assert.deepEqual(await cloud.queuedApprovals(db, a.user_id), queued);
  assert.deepEqual(await cloud.queuedApprovals(db, b.user_id), []);
  assert.equal(await cloud.isQueuedApproval(db, a.user_id, local.id), true);
  assert.equal(await cloud.isQueuedApproval(db, b.user_id, local.id), false);
  await assert.rejects(store.stampSlip(db, local.id, { ...stamp, method: 'proxy' }), /好友/);
  await assert.rejects(store.prepareRequest(db, local.id, Buffer.alloc(12)), /好友/);
  await assert.rejects(store.coolSlip(db, local.id), /待批/);
  await assert.rejects(cloud.queueApproval(db, b.user_id, draft, friend, null), /账号/);
  await assert.rejects(cloud.queueApproval(db, a.user_id, draft, { ...friend, id: 'fake' }, null), /好友/);
  await assert.rejects(cloud.queueApproval(db, a.user_id, draft, friend, 'file:///private.jpg'), /照片/);
  await assert.rejects(cloud.queueApproval(db, a.user_id, draft, friend,
    'data:image/jpeg;base64,' + 'A'.repeat(245764)), /照片/);
  assert.deepEqual(await cloud.queuedApprovals(db, a.user_id), queued);
  await cloud.releaseQueuedApproval(db, a.user_id, local.id);
  assert.equal(await cloud.isQueuedApproval(db, a.user_id, local.id), false);
  assert.deepEqual(await cloud.queuedApprovals(db, a.user_id), []);
  assert.equal((await store.stampSlip(db, local.id, stamp)).method, 'local');
});

test('待批和冷静中的原折都能转交好友，保留编号与原罐，清除冷静期和旧口令', async t => {
  const db = await connected(t);
  for (const cooling of [false, true]) {
    const original = await store.createSlip(db, { ...draft, image_path: 'tea.jpg' });
    if (cooling) {
      await store.prepareRequest(db, original.id, Buffer.alloc(12));
      await store.coolSlip(db, original.id);
    }
    const send = () => cloud.queueExistingApproval(db, a.user_id, original.id, friend, cooling ? photo : null);
    const [one, duplicate] = await Promise.allSettled([send(), send()]);
    assert.equal(one.status, 'fulfilled');
    assert.equal(duplicate.status, 'rejected');
    assert.deepEqual({ ...one.value }, {
      ...original, officer: null, method: 'remote', cloud_user_id: a.user_id, friend_id: b.user_id,
      friend_name: friend.remark, photo_data_url: cooling ? photo : null, sync_state: 'queued',
    });
    await assert.rejects(store.updateSlip(db, original.id, { price_fen: 1 }));
    await assert.rejects(store.reissueSlip(db, original.id));
  }
  const queued = await cloud.queuedApprovals(db, a.user_id);
  assert.equal(queued.length, 2);
  assert.equal((await db.getFirstAsync('SELECT COUNT(*) AS n FROM slips')).n, 2);
  assert.equal((await readSummary(db)).cooling, 0);
});

test('转交校验失败保留冷静时间和原图，不允许转交已结案或好友来折', async t => {
  const db = await connected(t);
  const original = await store.createSlip(db, draft);
  await store.coolSlip(db, original.id);
  const before = await db.getFirstAsync('SELECT * FROM slips');
  await assert.rejects(cloud.queueExistingApproval(db, b.user_id, original.id, friend, null), /账号/);
  await assert.rejects(cloud.queueExistingApproval(db, a.user_id, original.id, { ...friend, id: 'fake' }, null), /好友/);
  for (const bad of ['file:///private.jpg', 'data:image/jpeg;base64,/9j/' + 'A'.repeat(245760)]) {
    await assert.rejects(cloud.queueExistingApproval(db, a.user_id, original.id, friend, bad), /照片/);
  }
  assert.deepEqual(await db.getFirstAsync('SELECT * FROM slips'), before);
  await store.reissueSlip(db, original.id);
  await store.stampSlip(db, original.id, stamp);
  await assert.rejects(cloud.queueExistingApproval(db, a.user_id, original.id, friend, null));
  const incoming = await store.receiveRequest(db, {
    ...draft, requestId: 'draft', priceFen: 100, createdMs: 12, crc: '12345678',
  });
  await assert.rejects(cloud.queueExistingApproval(db, a.user_id, incoming.id, friend, null));
  assert.equal((await cloud.queuedApprovals(db, a.user_id)).length, 0);
});

async function pair(t) {
  const sender = await connected(t);
  const receiver = await connect(t);
  await cloud.saveAccount(receiver, b);
  const local = await cloud.queueApproval(sender, a.user_id, draft, friend, photo);
  const [invitation] = await cloud.queuedApprovals(sender, a.user_id);
  const pending = {
    ...invitation, cloud_id: 'cloud-1', sender_id: a.user_id, sender_name: a.nickname,
    status: 'pending', updated_ms: 10,
  };
  const final = {
    ...pending, status: 'vetoed', comment: '家里的锅也行。', seal: 'gourd', angle_deg: 3,
    decided_ms: Date.parse('2027-01-01T00:00:00+08:00'), updated_ms: 20,
  };
  return { sender, receiver, local, pending, final };
}

test('双端重复投递和旧消息不会重复入账，批复按原罐、北京时间和好友所用印章冻结', async t => {
  const { sender, receiver, local, pending, final } = await pair(t);
  const send = (item, cursor) => cloud.applyApprovals(sender, a.user_id, [item], 'sync', cursor);
  const receive = (item, cursor) => cloud.applyApprovals(receiver, b.user_id, [item], 'inbox', cursor);
  const [sent] = await send(pending);
  assert.equal(sent.sync_state, 'waiting');
  assert.equal(sent.cloud_id, pending.cloud_id);
  assert.deepEqual(await cloud.queuedApprovals(sender, a.user_id), []);
  assert.deepEqual(await send(pending, 10), []);
  await cloud.releaseQueuedApproval(sender, a.user_id, local.id);
  await assert.rejects(store.updateSlip(sender, local.id, { price_fen: 100 }));
  await assert.rejects(cloud.queueExistingApproval(sender, a.user_id, local.id, friend, null));
  await assert.rejects(store.stampSlip(sender, local.id, { ...stamp, method: 'face' }), /好友/);

  const [guest] = await receive(pending, 10);
  assert.equal(guest.origin, 'guest');
  assert.equal(guest.friend_id, a.user_id);
  assert.equal(guest.friend_name, a.nickname);
  assert.equal(guest.read_ms, null);
  assert.equal(guest.photo_data_url, photo);
  assert.equal(guest.vault_id, null);
  await cloud.markApprovalRead(receiver, guest.id);
  assert.deepEqual(await receive(pending, 10), []);
  assert.ok((await receiver.getFirstAsync('SELECT read_ms FROM slips')).read_ms);
  await assert.rejects(store.stampSlip(receiver, guest.id, stamp), /好友/);
  const [returned] = await receive(final);
  assert.equal(returned.id, guest.id);
  assert.equal(returned.sync_state, 'synced');
  assert.equal(returned.case_no, null);
  assert.equal((await readSummary(receiver)).vetoed, 0);
  assert.deepEqual(await receive(final, 20), []);
  assert.deepEqual(await receive(pending, 10), []);
  assert.equal((await cloud.readAccount(receiver)).inbox_cursor, 20);
  assert.equal((await cloud.readAccount(receiver)).sync_cursor, 0);

  await store.createVault(sender, '第二个罐', 56000, true);
  const another = await store.createSlip(sender, draft);
  await store.stampSlip(sender, another.id, stamp, final.decided_ms);
  const [confirmed] = await send(final, 20);
  assert.equal(confirmed.id, local.id);
  assert.equal(confirmed.case_year, 2027);
  assert.equal(confirmed.case_no, 2);
  assert.equal(confirmed.seal, 'gourd');
  assert.equal(confirmed.angle_deg, 3);
  assert.equal(confirmed.comment, final.comment);
  assert.equal(confirmed.decided_ms, final.decided_ms);
  assert.equal(confirmed.sync_state, 'synced');
  assert.deepEqual(await send({ ...final, status: 'approved' }, 20), []);
  assert.deepEqual(await send(pending, 10), []);
  await cloud.saveAccount(sender, a);
  assert.equal((await cloud.readAccount(sender)).sync_cursor, 20);
  assert.equal((await readSummary(sender, final.decided_ms)).saved, 0);
  await store.selectVault(sender, local.vault_id, true);
  assert.equal((await readSummary(sender, final.decided_ms)).saved, draft.price_fen);
});

test('确认响应丢失仍可直接同步终态，错误匹配和非法批复整页回滚，游标不越过失败记录', async t => {
  const { sender, receiver, local, pending, final } = await pair(t);
  for (const patch of [
    { sender_id: 'eve' }, { friend_user_id: 'eve' }, { title: '另一折' }, { price_fen: 1 },
    { client_slip_id: 'wrong' }, { updated_ms: -1 },
    { seal: 'invalid' }, { angle_deg: -9 }, { comment: '多\n行' }, { decided_ms: -1 },
    { cloud_id: 'wrong' },
  ]) {
    await assert.rejects(cloud.applyApprovals(sender, a.user_id, [pending, { ...final, ...patch }], 'sync', 20));
    assert.equal((await cloud.readAccount(sender)).sync_cursor, 0);
    assert.equal((await cloud.queuedApprovals(sender, a.user_id))[0].client_slip_id, local.id);
  }
  await assert.rejects(cloud.applyApprovals(receiver, b.user_id, [pending], 'sync', 10));
  await assert.rejects(cloud.applyApprovals(sender, a.user_id, [pending], 'inbox', 10));
  const [result] = await cloud.applyApprovals(sender, a.user_id, [final], 'sync', 20);
  assert.equal(result.status, 'vetoed');
  assert.equal(result.case_no, 1);
  assert.equal((await readSummary(sender)).vetoed, 1);
});

test('不同步他人账号，切换后清除旧来折，自己的待批折留在本机，换机不凭空造账', async t => {
  const { sender, receiver, local, pending, final } = await pair(t);
  await cloud.applyApprovals(receiver, b.user_id, [pending], 'inbox', 10);
  await assert.rejects(cloud.applyApprovals(receiver, b.user_id,
    [{ ...final, client_slip_id: 'other' }], 'inbox', 20), /不匹配/);
  await cloud.saveAccount(receiver, a);
  await assert.rejects(cloud.applyApprovals(receiver, b.user_id, [final], 'inbox', 20), /账号/);
  assert.deepEqual(await cloud.applyApprovals(receiver, a.user_id, [final], 'sync', 20), []);
  assert.equal(await receiver.getFirstAsync('SELECT * FROM slips'), null);
  assert.equal(await receiver.getFirstAsync('SELECT * FROM vaults'), null);

  await cloud.applyApprovals(sender, a.user_id, [pending], 'sync', 10);
  await cloud.saveAccount(sender, b);
  await assert.rejects(cloud.applyApprovals(sender, a.user_id, [final], 'sync', 20), /账号/);
  const kept = await sender.getFirstAsync('SELECT * FROM slips WHERE id=?', local.id);
  assert.equal(kept.sync_state, null);
  assert.equal(kept.friend_id, null);
  assert.equal(kept.photo_data_url, null);
  assert.equal(kept.method, 'local');
  assert.equal(kept.vault_id, local.vault_id);
  assert.equal((await cloud.readAccount(sender)).sync_cursor, 0);
  await cloud.saveAccount(sender, a);
  assert.deepEqual(await cloud.applyApprovals(sender, a.user_id, [final], 'sync', 20), []);
  assert.equal((await readSummary(sender)).vetoed, 0);
});

test('并发批复只写一次，文字备份排除云字段、照片、账号和好友，清账不重置权益', async t => {
  const { sender, receiver, final } = await pair(t);
  await cloud.setSignature(sender, a.user_id, 'proof');
  const batches = await Promise.all(Array.from({ length: 4 }, () =>
    cloud.applyApprovals(sender, a.user_id, [final], 'sync', 20)));
  assert.equal(batches.flat().length, 1);
  await cloud.queueApproval(sender, a.user_id, { ...draft, image_path: 'private.jpg' }, friend, photo);
  const backup = await exportBackup(sender);
  assert.doesNotMatch(backup, /cloud_|friend_id|friend_name|guest_client_id|photo_data_url|read_ms|sync_state/);
  assert.doesNotMatch(backup, /"account"|token|signature|proof|friends|private\.jpg|base64|周同学|阿梨|小周/);
  assert.equal(JSON.parse(backup).slips.length, 2);
  await cloud.applyApprovals(receiver, b.user_id, [final], 'inbox', 20);
  await importBackup(receiver, backup);
  assert.equal((await cloud.readAccount(receiver)).inbox_cursor, 0);
  assert.equal((await cloud.readAccount(receiver)).user_id, b.user_id);
  assert.equal((await readSummary(receiver)).saved, draft.price_fen);
  assert.equal((await receiver.getFirstAsync("SELECT seal FROM slips WHERE status='vetoed'")).seal, final.seal);
  assert.deepEqual(await cloud.queuedApprovals(receiver, b.user_id), []);
  assert.equal(await exportBackup(receiver), backup);
  await cloud.applyApprovals(receiver, b.user_id, [final], 'inbox', 20);
  await clearData(receiver);
  assert.equal((await cloud.readAccount(receiver)).inbox_cursor, 0);
  await clearData(sender, true);
  assert.equal((await cloud.readAccount(sender)).signature, 'proof');
  assert.deepEqual(await cloud.readFriends(sender), friends);
});

test('清空或导入时旧请求的响应不能越过已重置的游标，也不能给同编号的文字备份盖章', async t => {
  const { sender, receiver, local, pending, final } = await pair(t);
  const backup = await exportBackup(sender);
  const later = { ...pending, cloud_id: 'later', client_slip_id: 'later', updated_ms: 30 };
  for (const reset of [() => clearData(receiver), () => importBackup(receiver, backup)]) {
    await cloud.applyApprovals(receiver, b.user_id, [pending], 'inbox', 10, 0);
    const clearing = reset();
    const stale = cloud.applyApprovals(receiver, b.user_id, [later], 'inbox', 30, 10);
    await Promise.all([clearing, assert.rejects(stale, /同步/)]);
    assert.equal((await cloud.readAccount(receiver)).inbox_cursor, 0);
    assert.equal(await receiver.getFirstAsync("SELECT * FROM slips WHERE origin='guest'"), null);
  }
  const guests = await cloud.applyApprovals(receiver, b.user_id, [pending, later], 'inbox', 30, 0);
  assert.equal(guests.length, 2);
  const importing = importBackup(sender, backup);
  const late = cloud.applyApprovals(sender, a.user_id, [final], 'sync', 20);
  await importing;
  assert.deepEqual(await late, []);
  const restored = await sender.getFirstAsync('SELECT * FROM slips WHERE id=?', local.id);
  assert.equal(await cloud.isQueuedApproval(sender, a.user_id, local.id), false);
  assert.equal(restored.status, 'pending');
  assert.equal(restored.cloud_user_id, null);
  assert.equal((await readSummary(sender)).vetoed, 0);
});
