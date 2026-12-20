import { strict as assert } from 'node:assert';
import test from 'node:test';
import { connect } from './connect.mjs';
import * as store from '../src/db/slips.ts';
import * as cloud from '../src/db/cloud.ts';
import { readSummary } from '../src/db/summary.ts';
import { clearData, exportBackup, importBackup, MAX_BACKUP_BYTES } from '../src/db/backup.ts';
import { parseMessages } from '../src/domain/protocol.ts';

globalThis.__DEV__ = true;

test('跳过心愿引导也能递折子，不重复建罐，最后一个罐不能归档', async t => {
  const db = await connect(t);
  const first = await store.setupVault(db);
  assert.equal(first.name, '心愿小金库');
  assert.equal(first.target_fen, 300000);
  const settings = await db.getFirstAsync('SELECT * FROM settings');
  assert.equal(settings.intro_step, 3);
  assert.equal(settings.active_vault_id, first.id);
  assert.equal((await store.setupVault(db)).id, first.id);
  await assert.rejects(store.archiveVault(db, first.id), /至少|最后/);
  await assert.rejects(store.createVault(db, '海边', 40000, false), /编制/);
  const second = await store.createVault(db, '海边', 40000, true);
  assert.equal((await store.ensureActiveVault(db)).id, second.id);
  await store.selectVault(db, first.id, true);
  assert.equal((await store.ensureActiveVault(db)).id, first.id);
  await store.archiveVault(db, first.id);
  assert.equal((await store.ensureActiveVault(db)).id, second.id);
  await assert.rejects(store.selectVault(db, first.id, true), /归档/);
  await assert.rejects(store.archiveVault(db, second.id), /至少|最后/);
});

const draft = { title: '深夜的华夫饼机', price_fen: 29900, category: 'home' };

test('设为默认只影响之后递交的折子，已递交的折子仍记回原罐', async t => {
  const db = await connect(t);
  const camera = await store.setupVault(db, '相机', 600000);
  const trip = await store.createVault(db, '海边', 180000, true);
  await assert.rejects(store.selectVault(db, camera.id, false), /编制/);
  const pending = await store.createSlip(db, draft);
  assert.equal(pending.vault_id, trip.id);
  await store.selectVault(db, camera.id, true);
  const next = await store.createSlip(db, draft);
  assert.equal(next.vault_id, camera.id);
  assert.equal(next.target_fen, camera.target_fen);
  await store.stampSlip(db, pending.id, { decision: 'vetoed', comment: '', angle: 0 });
  assert.equal((await readSummary(db)).saved, 0);
  assert.equal((await db.getFirstAsync('SELECT vault_id FROM savings WHERE slip_id=?', pending.id)).vault_id, trip.id);
});

test('新建时修复未设目标的老库，工资茶价、目标与审批官为递交快照', async t => {
  const db = await connect(t);
  await store.saveSettings(db, {
    salary_mode: 'monthly', month_minutes: 7200, monthly_fen: 1200000,
    tea_fen: 1500, officer: 'friend',
  });
  const slip = await store.createSlip(db, draft);
  assert.equal(slip.status, 'pending');
  assert.equal(slip.vault_id, (await store.ensureActiveVault(db)).id);
  assert.equal(slip.target_fen, 300000);
  await store.saveSettings(db, { salary_mode: 'hourly', hourly_fen: 5000, tea_fen: 1700 });
  const row = await db.getFirstAsync('SELECT * FROM slips');
  assert.equal(row.hourly_fen, 10000);
  assert.equal(row.tea_fen, 1500);
  assert.equal(row.officer, 'friend');
  await assert.rejects(store.saveSettings(db, { hourly_fen: 0 }));
  await assert.rejects(store.createSlip(db, { ...draft, image_path: '../outside.jpg' }));
  await assert.rejects(store.createSlip(db, { ...draft, category: 'abc' }));
  await assert.rejects(store.createSlip(db, { ...draft, title: '  ' }));
});

test('深夜主题与自定义批语需要有效权限，重复语料拒绝写入', async t => {
  const db = await connect(t);
  await assert.rejects(store.saveSettings(db, { theme: 'dark' }, false), /编制/);
  await store.saveSettings(db, { theme: 'dark', muted: 1 }, true);
  assert.equal((await db.getFirstAsync('SELECT theme FROM settings')).theme, 'dark');
  await assert.rejects(store.addComment(db, 'future', '它能传十年吗？', false), /编制/);
  await store.addComment(db, 'future', '它能传十年吗？', true);
  await assert.rejects(store.addComment(db, 'future', '它能传十年吗？', true), /已有|重复/);
  const saved = await db.getFirstAsync('SELECT id FROM custom_comments');
  await store.removeComment(db, saved.id);
  assert.equal(await db.getFirstAsync('SELECT 1 FROM custom_comments'), null);
});

const veto = { decision: 'vetoed', comment: '先试试租三天。', angle: -7.8, seal: 'standard' };
const newYear = Date.parse('2027-01-01T00:00:00+08:00');

test('待批和冷静中均可改折，校验内容、保留快照和冷静截止时间，旧口令随修改失效', async t => {
  const db = await connect(t);
  const original = await store.createSlip(db, { ...draft, image_path: 'first.jpg' }, newYear);
  await store.saveSettings(db, { hourly_fen: 7777, tea_fen: 1234 });
  await store.createVault(db, '第二个心愿', 22222, true);
  const pending = await store.updateSlip(db, original.id, { title: '  早餐机 ', price_fen: 18900 });
  assert.deepEqual({ ...pending }, { ...original, title: '早餐机', price_fen: 18900 });
  const [old] = parseMessages(await store.prepareRequest(db, original.id, Buffer.alloc(12)));
  await store.coolSlip(db, original.id, newYear + 1);
  const cooling = await store.updateSlip(db, original.id, { category: 'other', reason: ' 试一试 ' });
  assert.deepEqual({ ...cooling }, {
    ...pending, category: 'other', reason: '试一试', status: 'cooling', method: 'remote', officer: null,
    cooled_ms: newYear + 1, due_ms: newYear + 172800001,
  });
  assert.equal(cooling.request_id, null);
  assert.equal(cooling.request_crc, null);
  for (const patch of [{ title: '  ' }, { title: '字'.repeat(61) }, { price_fen: 0 }, { price_fen: 1.5 },
    { category: 'invalid' }, { reason: '多\n行' }, { reason: '字'.repeat(121) }, { image_path: '../outside.jpg' }]) {
    await assert.rejects(store.updateSlip(db, original.id, patch));
  }
  assert.deepEqual(await db.getFirstAsync('SELECT * FROM slips'), cooling);
  await store.releaseDue(db, cooling.due_ms);
  await assert.rejects(store.matchReply(db, { requestId: old.requestId, requestCrc: old.crc }));
  await store.stampSlip(db, original.id, { ...veto, method: 'face' });
  await assert.rejects(store.updateSlip(db, original.id, { title: '结案后改名' }));
  const [demo] = await store.loadDemos(db);
  await assert.rejects(store.updateSlip(db, demo.id, { title: '改样品' }));
  const guest = await store.receiveRequest(db, old);
  await assert.rejects(store.updateSlip(db, guest.id, { title: '改来折' }));
});

test('只有编辑事务提交后才清理无人引用的旧图，提交失败仍保留原图', async t => {
  const db = await connect(t);
  const first = await store.createSlip(db, { ...draft, image_path: 'shared.jpg' });
  const second = await store.createSlip(db, { ...draft, image_path: 'shared.jpg' });
  const deleted = [];
  const remove = name => deleted.push(name);
  await store.updateSlip(db, first.id, { image_path: 'new.jpg' }, remove);
  assert.deepEqual(deleted, []);
  const retained = await store.updateSlip(db, first.id, { title: '只改标题', image_path: undefined }, remove);
  assert.equal(retained.image_path, 'new.jpg');
  assert.deepEqual(deleted, []);
  const broken = {
    ...db,
    withExclusiveTransactionAsync: work => db.withExclusiveTransactionAsync(async tx => {
      await work(tx);
      throw new Error('模拟提交失败');
    }),
  };
  await assert.rejects(store.updateSlip(broken, first.id, { image_path: null }, remove), /模拟提交失败/);
  assert.deepEqual(deleted, []);
  assert.equal((await db.getFirstAsync('SELECT image_path FROM slips WHERE id=?', first.id)).image_path, 'new.jpg');
  await store.updateSlip(db, first.id, { image_path: 'final.png' }, remove);
  await store.updateSlip(db, second.id, { image_path: null }, remove);
  assert.deepEqual(deleted, ['new.jpg', 'shared.jpg']);
});

test('本人冷静折可提前放回待批，仅一次生效，原折可继续审批', async t => {
  const db = await connect(t);
  const original = await store.createSlip(db, draft, newYear);
  await assert.rejects(store.reissueSlip(db, original.id));
  await store.coolSlip(db, original.id, newYear);
  await assert.rejects(store.stampSlip(db, original.id, veto, newYear + 1), /冷静/);
  assert.deepEqual(await store.reissueSlip(db, original.id), original);
  await assert.rejects(store.reissueSlip(db, original.id));
  const closed = await store.stampSlip(db, original.id, veto, newYear + 2);
  assert.equal(closed.status, 'vetoed');
  await assert.rejects(store.reissueSlip(db, original.id));
  assert.equal((await readSummary(db, newYear + 3)).saved, draft.price_fen);
});

test('免费修改心愿名和目标，原罐入账和历史折子保持不变，不可修改归档罐', async t => {
  const db = await connect(t);
  const original = await store.setupVault(db, '去看海', 300000);
  const slip = await store.createSlip(db, draft);
  const verdict = await store.stampSlip(db, slip.id, veto);
  const savings = await db.getAllAsync('SELECT * FROM savings');
  const changed = await store.updateVault(db, original.id, '  看极光  ', 750000);
  assert.deepEqual({ ...changed }, { ...original, name: '看极光', target_fen: 750000 });
  assert.deepEqual(await db.getAllAsync('SELECT * FROM savings'), savings);
  assert.deepEqual(await db.getFirstAsync('SELECT * FROM slips'), verdict);
  const { saved, goal, vault_name } = await readSummary(db);
  assert.deepEqual([saved, goal, vault_name], [29900, 750000, '看极光']);
  for (const [name, target] of [[' ', 1], ['海'.repeat(41), 1], ['旅行', 0], ['旅行', 1.5]]) {
    await assert.rejects(store.updateVault(db, original.id, name, target));
  }
  const other = await store.createVault(db, '画架', 70000, true);
  await store.updateVault(db, original.id, '徒步', 90000);
  assert.equal((await readSummary(db)).active_vault_id, other.id);
  await store.archiveVault(db, original.id);
  await assert.rejects(store.updateVault(db, original.id, '旅行', 50000), /归档/);
  await assert.rejects(store.updateVault(db, 'missing', '旅行', 50000));
});

test('改记只移动一笔驳回，两个心愿余额同步，默认罐、本月统计和递交快照不变', async t => {
  const db = await connect(t);
  const source = await store.setupVault(db, '海边', 120000);
  const spend = async (price_fen, time) => {
    const slip = await store.createSlip(db, { ...draft, price_fen }, time);
    return store.stampSlip(db, slip.id, veto, time);
  };
  const original = await spend(29901, newYear - 1);
  const other = await spend(101, newYear);
  const target = await store.createVault(db, '相机', 320000, true);
  await spend(50, newYear);
  const summary = () => readSummary(db, newYear);
  assert.equal((await summary()).saved, 50);
  await store.selectVault(db, source.id, true);
  const before = await summary();
  assert.equal(before.saved, 30002);
  assert.equal(before.intercepted, 151);

  const moved = await store.reassignSlipVault(db, original.id, target.id);
  assert.deepEqual({ ...moved }, { ...original, vault_id: target.id });
  assert.deepEqual({ ...await summary() }, { ...before, saved: 101 });
  const entries = await db.getAllAsync('SELECT * FROM savings');
  assert.equal(entries.length, 3);
  assert.equal(entries.reduce((sum, entry) => sum + entry.price_fen, 0), 30052);
  assert.equal(entries.find(entry => entry.slip_id === original.id).vault_id, target.id);
  assert.equal(entries.find(entry => entry.slip_id === other.id).vault_id, source.id);
  await store.selectVault(db, target.id, true);
  assert.equal((await summary()).saved, 29951);

  const backup = JSON.parse(await exportBackup(db));
  const restored = await connect(t);
  for (const version of [2, 1]) {
    backup.version = version;
    if (version === 1) delete backup.settings.seal;
    await importBackup(restored, JSON.stringify(backup));
    assert.deepEqual(await restored.getAllAsync('SELECT * FROM savings ORDER BY slip_id'),
      await db.getAllAsync('SELECT * FROM savings ORDER BY slip_id'));
    assert.equal((await readSummary(restored, newYear)).saved, 29951);
  }
});

test('拒绝改入归档罐、原罐或不存在的罐，拒绝非本人驳回入账，允许从归档罐转出', async t => {
  const db = await connect(t);
  const own = await store.createSlip(db, draft);
  await store.stampSlip(db, own.id, veto);
  const approved = await store.createSlip(db, draft);
  await store.stampSlip(db, approved.id, { ...veto, decision: 'approved' });
  const pending = await store.createSlip(db, draft);
  const cooling = await store.createSlip(db, draft);
  await store.coolSlip(db, cooling.id);
  const other = await connect(t);
  const sent = await store.createSlip(other, draft);
  const [request] = parseMessages(await store.prepareRequest(other, sent.id, Buffer.alloc(12)));
  const guest = await store.receiveRequest(db, request);
  const [demo] = await store.loadDemos(db);
  for (const slip of [guest, demo]) await store.stampSlip(db, slip.id, veto);
  const closed = await store.createVault(db, '旧心愿', 40000, true);
  const next = await store.createVault(db, '看海', 70000, true);
  await store.archiveVault(db, closed.id);
  const rows = () => db.getAllAsync('SELECT * FROM slips ORDER BY id');
  const before = await rows();
  for (const id of [closed.id, 'missing']) {
    await assert.rejects(store.reassignSlipVault(db, own.id, id), /归档|不存在/);
  }
  await assert.rejects(store.reassignSlipVault(db, own.id, own.vault_id), /改记/);
  for (const id of [approved.id, pending.id, cooling.id, guest.id, demo.id, 'missing']) {
    await assert.rejects(store.reassignSlipVault(db, id, next.id), /改记/);
  }
  assert.deepEqual(await rows(), before);
  await store.archiveVault(db, own.vault_id);
  assert.equal((await store.reassignSlipVault(db, own.id, next.id)).vault_id, next.id);
  assert.equal((await readSummary(db)).saved, draft.price_fen);
});

test('云端驳回可改记，重复同步不覆盖新归属或重复入账', async t => {
  const db = await connect(t);
  const user = { user_id: 'a', nickname: '甲', code: 'DS-222222', avatar: 'leaf' };
  const friend = { user_id: 'b', nickname: '乙', code: 'DS-333333', avatar: 'peach', id: 'ab', remark: '', message: '' };
  await cloud.saveAccount(db, user);
  await cloud.saveFriends(db, user.user_id, { friends: [friend], incoming: [], outgoing: [] });
  const queued = await cloud.queueApproval(db, user.user_id, draft, friend, null);
  const [invitation] = await cloud.queuedApprovals(db, user.user_id);
  const reply = {
    ...invitation, cloud_id: 'cloud-1', sender_id: user.user_id, sender_name: user.nickname,
    status: 'vetoed', angle_deg: 2, seal: 'round', comment: '缓缓', decided_ms: newYear, updated_ms: newYear,
  };
  const sync = () => cloud.applyApprovals(db, user.user_id, [reply], 'sync');
  const [verdict] = await sync();
  const next = await store.createVault(db, '相机', 500000, true);
  const moved = await store.reassignSlipVault(db, queued.id, next.id);
  assert.deepEqual({ ...moved }, { ...verdict, vault_id: next.id });
  assert.deepEqual(await sync(), []);
  assert.deepEqual(await db.getFirstAsync('SELECT * FROM slips'), moved);
  const { saved, intercepted, vetoed } = await readSummary(db, newYear);
  assert.deepEqual([saved, intercepted, vetoed], [29900, 29900, 1]);
});

test('二十枚印章均可设为默认并盖章，免费限方章和圆月官印，拒绝越权写入', async t => {
  const db = await connect(t);
  assert.deepEqual(store.seals, [
    'standard', 'round', 'steel', 'post',
    'jade', 'plum', 'gourd', 'fan', 'cloud',
    'void', 'audit', 'receipt', 'clock', 'vault',
    'cat', 'dog', 'ticket', 'lantern', 'coffee', 'ribbon',
  ]);
  for (const seal of store.seals) {
    const pro = seal !== 'standard' && seal !== 'round';
    const slip = await store.createSlip(db, draft);
    if (pro) {
      await assert.rejects(store.saveSettings(db, { seal }), /编制/);
      await assert.rejects(store.stampSlip(db, slip.id, { ...veto, seal }), /编制/);
    }
    await store.saveSettings(db, { seal }, pro);
    assert.equal((await readSummary(db)).seal, seal);
    const result = await store.stampSlip(db, slip.id, { ...veto, seal: undefined, pro });
    assert.equal(result.seal, seal);
  }
  for (const seal of ['unknown', 'CAT', '', null]) {
    await assert.rejects(store.saveSettings(db, { seal, muted: 1 }, true), /印章/);
  }
  assert.equal((await readSummary(db)).seal, 'ribbon');
  assert.equal((await readSummary(db)).muted, 0);
});

test('免费版单折选圆月官印，不改公文方章默认值', async t => {
  const db = await connect(t);
  const slip = await store.createSlip(db, draft);
  const result = await store.stampSlip(db, slip.id, { ...veto, seal: 'round' });
  assert.equal(result.seal, 'round');
  assert.equal((await readSummary(db)).seal, 'standard');
});

test('面对面批复冻结所用印章，丢失权益时默认回退公文方章，不重写历史或偏好', async t => {
  const db = await connect(t);
  await store.saveSettings(db, { seal: 'jade', tea_fen: 2400 }, true);
  const face = await store.createSlip(db, { ...draft, method: 'face' });
  const result = await store.stampSlip(db, face.id, { ...veto, seal: undefined, pro: true });
  assert.equal(result.seal, 'jade');
  assert.equal(result.method, 'face');
  await store.saveSettings(db, { seal: 'post' }, true);
  await store.saveSettings(db, { muted: 1 });
  const next = await store.createSlip(db, draft);
  await assert.rejects(store.stampSlip(db, next.id, { ...veto, seal: 'post' }), /编制/);
  await assert.rejects(store.stampSlip(db, next.id, { ...veto, seal: 'unknown', pro: true }), /印章/);
  assert.equal((await store.stampSlip(db, next.id, { ...veto, seal: undefined })).seal, 'standard');
  assert.equal((await db.getFirstAsync('SELECT seal FROM slips WHERE id=?', face.id)).seal, 'jade');
  const summary = await readSummary(db);
  assert.equal(summary.seal, 'post');
  assert.equal(summary.tea_fen, 2400);
  assert.equal(summary.muted, 1);
  await store.saveSettings(db, { seal: 'standard' });
  assert.equal((await readSummary(db)).seal, 'standard');
});

test('并发盖章只成功一次，同年连续编号，跨年从一开始，历史归属不变', async t => {
  const db = await connect(t);
  const slips = await Promise.all(Array.from({ length: 4 }, () => store.createSlip(db, draft, newYear - 60000)));
  const originalId = slips[0].vault_id;
  await store.createVault(db, '去看海', 150000, true);
  await store.archiveVault(db, originalId);
  const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) =>
    store.stampSlip(db, slips[0].id, i % 2 === 0 ? veto : { ...veto, decision:'approved' }, newYear - 1)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results[0].value.case_no, 1);
  assert.equal(results[0].value.case_year, 2026);
  assert.equal(results[0].value.angle_deg, -7.8);
  const others = await Promise.all(slips.slice(1, 3).map(s => store.stampSlip(db, s.id, veto, newYear - 1)));
  assert.deepEqual(others.map(s => s.case_no), [2, 3]);
  const next = await store.stampSlip(db, slips[3].id, veto, newYear);
  assert.equal(next.case_no, 1);
  assert.equal(next.case_year, 2027);
  assert.equal((await db.getFirstAsync('SELECT SUM(price_fen) AS n FROM savings WHERE vault_id=?', originalId)).n, 119600);
});

test('入柜到期边界与自动出柜，判决前检查冷静期，勿提前裁决', async t => {
  const db = await connect(t);
  const slip = await store.createSlip(db, draft, 0);
  await store.coolSlip(db, slip.id, 100);
  await assert.rejects(store.coolSlip(db, slip.id, 101));
  await assert.rejects(store.stampSlip(db, slip.id, veto, 172800099), /冷静/);
  assert.equal(await store.releaseDue(db, 172800099), 0);
  assert.equal(await store.releaseDue(db, 172800100), 1);
  await store.coolSlip(db, slip.id, 172800100);
  await assert.rejects(store.stampSlip(db, slip.id, { ...veto, seal:'cat' }, 345600100), /编制/);
  const stamped = await store.stampSlip(db, slip.id, { ...veto, seal:'cat', pro:true }, 345600100);
  assert.equal(stamped.seal, 'cat');
  assert.equal(stamped.status, 'vetoed');
  await assert.rejects(store.coolSlip(db, slip.id));
});

test('三张演示折子可重复加载或清除，演示驳回不占编号、不改变统计', async t => {
  const db = await connect(t);
  const samples = await store.loadDemos(db);
  assert.equal(samples.length, 3);
  assert.ok(samples.every(s => s.origin === 'demo'));
  const result = await store.stampSlip(db, samples[0].id, veto);
  assert.equal(result.case_no, null);
  assert.equal(await db.getFirstAsync('SELECT 1 FROM savings'), null);
  const own = await store.createSlip(db, draft);
  await store.loadDemos(db);
  assert.equal((await db.getFirstAsync('SELECT COUNT(*) AS n FROM slips')).n, 4);
  await store.clearDemos(db);
  const remaining = await db.getAllAsync('SELECT * FROM slips');
  assert.deepEqual(remaining, [own]);
});

test('非开发环境拒绝重载演示折，不得先清空已有记录', async t => {
  const db = await connect(t);
  t.after(() => { globalThis.__DEV__ = true; });
  const samples = await store.loadDemos(db);
  globalThis.__DEV__ = false;
  await assert.rejects(store.loadDemos(db), /开发/);
  delete globalThis.__DEV__;
  await assert.rejects(store.loadDemos(db), /开发/);
  assert.deepEqual(await db.getAllAsync('SELECT * FROM slips ORDER BY created_ms DESC'), samples);
});

test('开发版刷新保留演示折，正式版启动和重复刷新只清除演示折', async t => {
  const db = await connect(t);
  const other = await connect(t);
  t.after(() => { globalThis.__DEV__ = true; });
  const own = await store.createSlip(db, draft);
  const sent = await store.createSlip(other, draft);
  const [request] = parseMessages(await store.prepareRequest(other, sent.id, Buffer.alloc(12)));
  const guest = await store.receiveRequest(db, request);
  const [demo] = await store.loadDemos(db);
  await store.stampSlip(db, demo.id, veto);
  const before = await readSummary(db);
  assert.equal((await db.getFirstAsync("SELECT COUNT(*) AS n FROM slips WHERE origin='demo'")).n, 3);

  globalThis.__DEV__ = false;
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await readSummary(db), before);
    assert.deepEqual(await db.getAllAsync('SELECT * FROM slips ORDER BY origin'), [guest, own]);
  }
});

test('双端重发复用旧请示，拒绝孤立回执、串单、冷静中回执与重放', async t => {
  const a = await connect(t);
  const b = await connect(t);
  const slip = await store.createSlip(a, { ...draft, method: 'remote' }, 1000);
  const text = await store.prepareRequest(a, slip.id, Buffer.from('00112233445566778899aabb', 'hex'));
  assert.equal(await store.prepareRequest(a, slip.id, Buffer.alloc(12)), text);
  const [message] = parseMessages(text);
  await assert.rejects(store.receiveRequest(a, message), /自己/);
  const guest = await store.receiveRequest(b, message);
  assert.equal(guest.origin, 'guest');
  assert.equal(guest.vault_id, null);
  assert.equal((await store.receiveRequest(b, message)).id, guest.id);
  await assert.rejects(store.receiveRequest(b, { ...message, crc: '3590be98' }), /不匹配|冲突/);
  assert.throws(() => store.replyText(guest), /盖章/);
  const verdict = await store.stampSlip(b, guest.id, { ...veto, seal: 'cat', pro: true });
  assert.equal(verdict.seal, 'cat');
  assert.equal(verdict.case_no, null);
  assert.equal((await store.receiveRequest(b, message)).status, 'vetoed');
  const [reply] = parseMessages(store.replyText(verdict));
  assert.equal(reply.requestCrc, message.crc);
  await assert.rejects(store.matchReply(b, reply), /匹配/);
  await assert.rejects(store.matchReply(a, { ...reply, requestCrc: 'ffffffff' }), /匹配/);
  const approval = { ...veto, method: 'remote', request_id: reply.requestId, request_crc: reply.requestCrc };
  await assert.rejects(store.stampSlip(a, slip.id, veto), /匹配/);
  await assert.rejects(store.stampSlip(a, slip.id, { ...approval, request_id: 'wrong' }), /匹配/);
  await store.coolSlip(a, slip.id, 2000);
  await assert.rejects(store.matchReply(a, reply, 2001), /冷静/);
  await assert.rejects(store.stampSlip(a, slip.id, approval, 2001), /冷静/);
  const matched = await store.matchReply(a, reply, 172802000);
  assert.equal(matched.id, slip.id);
  const own = await store.stampSlip(a, matched.id, { ...approval, seal: 'steel', pro: true });
  assert.equal(own.seal, 'steel');
  assert.equal(own.comment, reply.comment);
  assert.equal(own.status, reply.decision);
  assert.equal(own.case_no, 1);
  await assert.rejects(store.matchReply(a, reply), /结案/);
  await assert.rejects(store.stampSlip(a, matched.id, approval), /结案/);
  assert.equal(await b.getFirstAsync('SELECT 1 FROM savings'), null);
});

test('本人远程代批先结案，迟到回执不能覆盖原判决', async t => {
  const a = await connect(t);
  const slip = await store.createSlip(a, draft);
  const [q] = parseMessages(await store.prepareRequest(a, slip.id, Buffer.alloc(12)));
  const result = await store.stampSlip(a, slip.id, { ...veto, method:'proxy' });
  assert.equal(result.method, 'proxy');
  await assert.rejects(store.matchReply(a, {
    requestId: q.requestId, requestCrc: q.crc, decision:'approved', kind:'reply', comment:'买！',
  }), /结案|不匹配/);
});

const testSignature = Buffer.alloc(64, 123).toString('base64url');
async function grantForTest(db) {
  await db.runAsync(`INSERT INTO redemptions(digest, channel, campaign, redeemed_ms, signature)
    VALUES(?, 'XHS', '测试', 1, ?)`, 'a'.repeat(64), testSignature);
}

test('新版备份恢复合法默认章，旧版补标准章，未入编恢复时扩展默认章回退', async t => {
  const db = await connect(t);
  await store.saveSettings(db, { seal: 'plum', hourly_fen: 6300, muted: 1 }, true);
  const own = await store.createSlip(db, draft);
  await store.stampSlip(db, own.id, { ...veto, seal: 'void', pro: true });
  const current = await exportBackup(db);
  const backup = JSON.parse(current);
  assert.equal(backup.version, 2);
  assert.equal(backup.settings.seal, 'plum');
  await clearData(db);
  assert.equal((await readSummary(db)).seal, 'standard');
  await importBackup(db, current, true);
  assert.equal(await exportBackup(db), current);
  await importBackup(db, current, false);
  assert.equal((await readSummary(db)).seal, 'standard');
  assert.equal((await db.getFirstAsync('SELECT seal FROM slips')).seal, 'void');

  backup.version = 1;
  delete backup.settings.seal;
  await store.saveSettings(db, { seal: 'steel' }, true);
  await importBackup(db, JSON.stringify(backup), true);
  const restored = JSON.parse(await exportBackup(db));
  assert.deepEqual(restored, {
    ...backup, version: 2, settings: { ...backup.settings, seal: 'standard' },
  });
});

test('备份可恢复新增默认章，免费版保留圆月官印及全部二十种结案章', async t => {
  const db = await connect(t);
  for (const seal of store.seals) {
    const slip = await store.createSlip(db, draft);
    await store.stampSlip(db, slip.id, { ...veto, seal, pro: true });
  }
  await store.saveSettings(db, { seal: 'coffee' }, true);
  const paid = await exportBackup(db);
  const target = await connect(t);
  await importBackup(target, paid, true);
  assert.equal(await exportBackup(target), paid);

  await store.saveSettings(db, { seal: 'round' });
  const free = await exportBackup(db);
  await importBackup(target, free);
  assert.equal((await readSummary(target)).seal, 'round');
  assert.equal(await exportBackup(target), free);
});

test('备份只迁移本人文字与配置，不携带私图、生成列、口令、演示、访客、权益', async t => {
  const db = await connect(t);
  const source = await connect(t);
  await grantForTest(db);
  await store.setupVault(db, '去大理', 290000);
  await store.saveSettings(db, { intro_step: 4, theme: 'dark', muted: 1 }, true);
  await store.addComment(db, 'friend', '够买回家的票了。', true);
  const first = await store.createSlip(db, { ...draft, image_path:'local_photo.jpg' });
  await store.stampSlip(db, first.id, veto, newYear - 1);
  const second = await store.createSlip(db, draft);
  const [oldRequest] = parseMessages(await store.prepareRequest(db, second.id, Buffer.alloc(12)));
  await store.coolSlip(db, second.id, newYear);
  await store.loadDemos(db);
  const guest = await store.createSlip(source, draft);
  const [q] = parseMessages(await store.prepareRequest(source, guest.id, Buffer.alloc(12, 4)));
  await store.receiveRequest(db, q);
  const text = await exportBackup(db);
  assert.ok(!text.includes(oldRequest.requestId));
  assert.ok(!text.includes(q.requestId));
  assert.doesNotMatch(text, /local_photo|image_path|request_crc|request_id|due_ms|redemptions|signature|guest|demo/);
  assert.ok(!text.includes(testSignature));
  assert.equal(JSON.parse(text).slips.length, 2);
  await importBackup(source, text, true);
  assert.equal(await exportBackup(source), text);
  assert.equal(await source.getFirstAsync('SELECT * FROM redemptions'), null);
  assert.equal((await source.getFirstAsync('SELECT due_ms FROM slips WHERE id=?', second.id)).due_ms, newYear + 172800000);
  assert.equal((await source.getFirstAsync('SELECT price_fen FROM savings')).price_fen, 29900);
  await importBackup(db, text);
  assert.equal((await db.getFirstAsync('SELECT theme FROM settings')).theme, 'light');
  assert.equal((await db.getFirstAsync('SELECT COUNT(*) n FROM redemptions')).n, 1);
  assert.equal((await db.getFirstAsync('SELECT signature FROM redemptions')).signature, testSignature);
  assert.equal((await db.getFirstAsync('SELECT COUNT(*) n FROM slips')).n, 2);
  assert.equal((await db.getFirstAsync('SELECT COUNT(*) n FROM custom_comments')).n, 1);
  assert.equal((await db.getFirstAsync('SELECT COUNT(image_path) n FROM slips')).n, 0);
});

test('格式、版本、大小、角色、枚举、金额、快照、主外键校验失败，均不能改动原库', async t => {
  const db = await connect(t);
  await grantForTest(db);
  const data = await store.createSlip(db, draft);
  await store.stampSlip(db, data.id, veto, newYear);
  const valid = await exportBackup(db);
  await assert.rejects(importBackup(db, '{'), /备份/);
  await assert.rejects(importBackup(db, '茶'.repeat(Math.floor(MAX_BACKUP_BYTES / 3) + 1)), /大小|过大|太大|超出/);
  for (const mutate of [
    d => d.version++,
    d => d.version = 1,
    d => delete d.settings.seal,
    d => d.settings.seal = 'unknown',
    d => d.settings.seal = null,
    d => d.redemptions = [],
    d => d.settings.active_vault_id = null,
    d => d.vaults[0].archived_ms = 22,
    d => d.slips[0].origin = 'demo',
    d => d.slips[0].category = 'unknown',
    d => d.slips[0].title = '藏\0字',
    d => d.slips[0].price_fen = '29900',
    d => d.slips[0].target_fen = 0,
    d => d.slips[0].hourly_fen = 1.5,
    d => d.slips[0].case_year = 2026,
    d => d.slips[0].case_no = Number.MAX_SAFE_INTEGER,
    d => d.slips[0].seal = 'unknown',
    d => d.slips[0].angle_deg = 15,
    d => d.slips[0].status = 'pending',
    d => d.slips[0].vault_id = 'b'.repeat(32),
    d => d.slips.push(d.slips[0]),
    d => d.slips[0].image_path = 'secret.jpg',
  ]) {
    const backup = JSON.parse(valid);
    backup.settings.tea_fen = 2200;
    mutate(backup);
    await assert.rejects(importBackup(db, JSON.stringify(backup)), /备份/);
    assert.equal(await exportBackup(db), valid);
  }
  assert.equal((await db.getFirstAsync('SELECT COUNT(*) n FROM redemptions')).n, 1);
});

test('清空默认回到首次引导并保留核销，再次明确选择才清除权益', async t => {
  const db = await connect(t);
  const empty = await exportBackup(db);
  await grantForTest(db);
  await store.createSlip(db, draft);
  await store.addComment(db, 'friend', '留着去旅游吧。', true);
  await store.saveSettings(db, { intro_step: 4, muted: 1 });
  await clearData(db);
  assert.equal(await exportBackup(db), empty);
  assert.equal((await db.getFirstAsync('SELECT COUNT(*) n FROM redemptions')).n, 1);
  assert.equal((await db.getFirstAsync('SELECT signature FROM redemptions')).signature, testSignature);
  await importBackup(db, empty);
  await clearData(db, true);
  assert.equal(await db.getFirstAsync('SELECT * FROM redemptions'), null);
});

test('大批量导入末尾冲突时回滚所有批次，成功恢复后年度编号仍接续', async t => {
  const db = await connect(t);
  await store.saveSettings(db, { salary_mode: 'monthly', monthly_fen: 850000, month_minutes: 11700 });
  const first = await store.createSlip(db, draft, newYear);
  await store.stampSlip(db, first.id, veto, newYear);
  const original = await exportBackup(db);
  const data = JSON.parse(original);
  data.slips = Array.from({ length: 101 }, (_, i) => ({
    ...data.slips[0], id: 'example_' + i, case_no: i + 1,
    title: "烘焙课'); DELETE FROM slips; --",
  }));
  data.slips[100].case_no = 1;
  await assert.rejects(importBackup(db, JSON.stringify(data)), /冲突/);
  assert.equal(await exportBackup(db), original);
  data.slips[100].case_no = 101;
  await importBackup(db, JSON.stringify(data));
  assert.equal((await db.getFirstAsync('SELECT COUNT(*) AS n FROM savings')).n, 101);
  const next = await store.createSlip(db, draft, newYear);
  assert.equal((await store.stampSlip(db, next.id, veto, newYear)).case_no, 102);
});
