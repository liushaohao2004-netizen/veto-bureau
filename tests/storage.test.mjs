import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate, migrations } from '../src/db/migrations.ts';
import { readSummary } from '../src/db/summary.ts';

function database(t, version = 0) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  if (version) {
    for (const sql of migrations.slice(0, version)) db.exec(sql);
    db.exec('PRAGMA user_version=' + version);
  }
  // Same SQL and transaction boundaries as the native connection.
  const connection = {
    execAsync: async sql => db.exec(sql),
    getFirstAsync: async (sql, ...params) => db.prepare(sql).get(...params) ?? null,
    runAsync: async (sql, ...params) => db.prepare(sql).run(...params),
  };
  return { db, connection, init: () => migrate(connection), summary: now => readSummary(connection, now) };
}

test('初装只有默认设置，重复启动保留用户数据，拒绝高版本库', async t => {
  const { db, init } = database(t);
  await init();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  const settings = db.prepare('SELECT * FROM settings').get();
  assert.equal(settings.hourly_fen, 5000);
  assert.equal(settings.tea_fen, 1800);
  assert.equal(settings.theme, 'light');
  assert.equal(settings.seal, 'standard');
  assert.throws(() => db.exec("UPDATE settings SET seal='unknown'"), /CHECK/);
  assert.throws(() => db.exec('UPDATE settings SET seal=NULL'), /NOT NULL/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slips').get().n, 0);
  db.exec("UPDATE settings SET theme='dark'");
  await init();
  assert.equal(db.prepare('SELECT theme FROM settings').get().theme, 'dark');
  db.exec('PRAGMA user_version=8');
  await assert.rejects(init, /版本/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 8);
  assert.equal(db.isTransaction, false);
});

function fixture(db) {
  db.exec("INSERT INTO vaults(id, name, target_fen, created_ms) VALUES('v', '去看海', 300000, 0)");
  const add = db.prepare(`INSERT INTO slips(id, origin, title, price_fen, category,
    created_ms, vault_id, hourly_fen, tea_fen, target_fen)
    VALUES(?, ?, '华夫饼机', 29900, 'home', 1, ?, 5000, 1800, 300000)`);
  for (const origin of ['own', 'guest', 'demo']) {
    add.run(origin, origin, origin === 'own' ? 'v' : null);
  }
}

test('第一版原位升至第七版，保留账户偏好、心愿罐、已盖章折子、批语与本机核销', async t => {
  const { db, init, summary } = database(t, 1);
  fixture(db);
  db.exec(`
    UPDATE settings SET theme='dark', muted=1, hourly_fen=8600, officer='friend',
      active_vault_id='v', intro_step=4;
    UPDATE slips SET status='vetoed', decided_ms=20, case_year=1970, case_no=1,
      comment='等打折。', angle_deg=-2, seal='jade' WHERE id='own';
    INSERT INTO custom_comments VALUES('note', 'friend', '能抵半个月早饭。');
  `);
  db.prepare("INSERT INTO redemptions VALUES(?, 'XHS', '旧批次', 20)").run('a'.repeat(64));
  const snapshot = ['vaults', 'slips', 'custom_comments'].map(table => {
    const fields = db.prepare('PRAGMA table_xinfo(' + table + ')').all().map(row => row.name);
    return () => db.prepare('SELECT ' + fields + ' FROM ' + table + ' ORDER BY rowid').all();
  });
  const before = snapshot.map(read => read());
  const redemption = db.prepare('SELECT * FROM redemptions').get();
  const settings = db.prepare('SELECT * FROM settings').get();
  await init();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7);
  assert.deepEqual({ ...db.prepare('SELECT * FROM settings').get() }, { ...settings, seal: 'standard' });
  assert.deepEqual({ ...db.prepare('SELECT * FROM redemptions').get() }, { ...redemption, signature: null });
  assert.deepEqual(snapshot.map(read => read()), before);
  assert.equal((await summary(20)).saved, 29900);
  db.exec("UPDATE settings SET seal='cat'");
  await init();
  assert.equal((await summary(20)).seal, 'cat');
  assert.deepEqual(snapshot.map(read => read()), before);
  db.exec("INSERT INTO vaults VALUES('next','相机', 800000, 30, NULL)");
  db.exec("UPDATE slips SET vault_id='next' WHERE id='own'");
  assert.equal((await summary(20)).saved, 0);
  assert.equal(db.prepare('SELECT vault_id FROM savings').get().vault_id, 'next');
  assert.throws(() => db.exec("UPDATE slips SET price_fen=1 WHERE id='own'"), /final verdict/);
});

test('第一版跨版本升级提交失败时回滚两列和版本号，下一次启动可重试', async t => {
  const { db, connection, init } = database(t, 1);
  db.exec('UPDATE settings SET tea_fen=2300');
  const before = db.prepare('SELECT * FROM settings').get();
  await assert.rejects(migrate({
    ...connection,
    execAsync: async sql => {
      if (sql === 'COMMIT') throw new Error('模拟中断');
      await connection.execAsync(sql);
    },
  }), /模拟中断/);
  assert.equal(db.isTransaction, false);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.deepEqual(db.prepare('SELECT * FROM settings').get(), before);
  assert.throws(() => db.prepare('SELECT signature FROM redemptions'), /no such column/);
  await init();
  assert.deepEqual({ ...db.prepare('SELECT * FROM settings').get() }, { ...before, seal: 'standard' });
});

test('第二版升级保留已选印章和原渠道核销，旧记录签名留空', async t => {
  const { db, init } = database(t, 2);
  db.exec("UPDATE settings SET seal='steel'");
  db.prepare("INSERT INTO redemptions VALUES(?, 'KOL', '旧批次', 20)").run('b'.repeat(64));
  const before = db.prepare('SELECT * FROM redemptions').get();
  await init();
  await init();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7);
  assert.equal(db.prepare('SELECT seal FROM settings').get().seal, 'steel');
  assert.deepEqual({ ...db.prepare('SELECT * FROM redemptions').get() }, { ...before, signature: null });
});

test('第三版升级保留所有设置和心愿罐外键，解除旧七章限制', async t => {
  const { db, init } = database(t, 3);
  db.exec(`
    INSERT INTO vaults(id, name, target_fen, created_ms) VALUES('v', '去看海', 300000, 0);
    UPDATE settings SET salary_mode='monthly', hourly_fen=3900, monthly_fen=780000,
      month_minutes=12000, tea_fen=2500, officer='sage', theme='dark', muted=1,
      intro_step=4, active_vault_id='v', seal='plum';
  `);
  const before = db.prepare('SELECT * FROM settings').get();
  assert.throws(() => db.exec("UPDATE settings SET seal='round'"), /CHECK/);
  await init();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7);
  assert.deepEqual(db.prepare('SELECT * FROM settings').get(), before);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.throws(() => db.exec("UPDATE settings SET active_vault_id='absent'"), /FOREIGN KEY/);
  assert.throws(() => db.exec('DELETE FROM vaults'), /FOREIGN KEY/);
  assert.throws(() => db.exec('UPDATE settings SET monthly_fen=NULL'), /CHECK/);
  db.exec("UPDATE settings SET seal='round'");
  db.exec("UPDATE settings SET seal='ribbon'");
  await init();
  assert.equal(db.prepare('SELECT seal FROM settings').get().seal, 'ribbon');
});

test('第四版升级不关联旧口令、历史结案或本机账号，迁移中断可重试', async t => {
  const { db, init, connection } = database(t, 4);
  fixture(db);
  db.exec(`
    UPDATE settings SET active_vault_id='v', seal='round', intro_step=4;
    UPDATE slips SET method='remote', request_id='legacy', request_crc='12345678' WHERE id='guest';
    UPDATE slips SET status='vetoed', decided_ms=20, case_year=1970, case_no=1,
      comment='等打折。', angle_deg=-2, seal='ribbon' WHERE id='own';
  `);
  const rows = () => db.prepare('SELECT * FROM slips ORDER BY id').all();
  const before = rows();
  await assert.rejects(migrate({
    ...connection,
    execAsync: async sql => {
      if (sql === 'COMMIT') throw new Error('模拟中断');
      await connection.execAsync(sql);
    },
  }), /模拟中断/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4);
  assert.deepEqual(rows(), before);
  await init();
  await init();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7);
  assert.deepEqual(rows().map(row => ({ ...row })), before.map(row => ({
    ...row, cloud_id: null, friend_id: null, friend_name: null, sync_state: null,
    cloud_user_id: null, guest_client_id: null, photo_data_url: null, read_ms: null,
  })));
  assert.equal(db.prepare('SELECT seal FROM settings').get().seal, 'round');
  assert.equal(db.prepare('SELECT * FROM account').get(), undefined);
  assert.equal(db.prepare('SELECT * FROM friends').get(), undefined);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('第五版升至第七版允许冷静中编辑及提前出柜，仍禁止直接驳回或准奏', async t => {
  const { db, init } = database(t, 5);
  fixture(db);
  db.exec("UPDATE slips SET status='cooling', cooled_ms=100 WHERE id='own'");
  const edit = () => db.exec("UPDATE slips SET title='早餐机' WHERE id='own'");
  assert.throws(edit, /cooling/);
  await init();
  edit();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7);
  const read = () => db.prepare("SELECT * FROM slips WHERE id='own'").get();
  assert.equal(read().due_ms, 172800100);
  const stamp = db.prepare(`UPDATE slips SET status=?, cooled_ms=NULL, decided_ms=120, case_year=1970, case_no=1,
    comment='批语', angle_deg=-2, seal='standard' WHERE id='own'`);
  for (const status of ['approved', 'vetoed']) assert.throws(() => stamp.run(status), /cooling/);
  db.exec("UPDATE slips SET status='pending', cooled_ms=NULL WHERE id='own'");
  assert.equal(read().due_ms, null);
  assert.equal(stamp.run('approved').changes, 1);
  assert.throws(edit, /final verdict/);
});

test('第六版升至第七版只开放本人驳回改罐，结案和云端字段不可随改罐一并改写', async t => {
  const { db, init } = database(t, 6);
  fixture(db);
  db.exec(`
    INSERT INTO vaults VALUES ('next', '相机', 800000, 30, NULL), ('old', '耳机', 10000, 10, 20);
    UPDATE slips SET status='vetoed', decided_ms=20, case_year=1970, case_no=1,
      comment='等打折。', angle_deg=-2, seal='jade', method='remote',
      cloud_id='invite', cloud_user_id='sender', friend_id='friend', friend_name='搭子', sync_state='synced'
      WHERE id='own';
    UPDATE slips SET status='vetoed', decided_ms=20, comment='等等', angle_deg=0, seal='standard'
      WHERE origin IN ('demo','guest');
    INSERT INTO slips(id, title, price_fen, category, created_ms, vault_id, hourly_fen, tea_fen,
      target_fen, status, decided_ms, case_year, case_no, comment, angle_deg, seal)
      VALUES('ok', '茶', 1500, 'food', 1, 'v', 5000, 1800, 300000, 'approved', 20, 1970, 2, '买', 1, 'round');
  `);
  const move = (id, target) => db.prepare('UPDATE slips SET vault_id=? WHERE id=?').run(target, id);
  const rows = () => db.prepare('SELECT * FROM slips ORDER BY id').all();
  const before = rows();
  assert.throws(() => move('own', 'next'), /final verdict/);
  await init();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7);
  assert.deepEqual(rows(), before);
  for (const id of ['ok', 'guest', 'demo']) assert.throws(() => move(id, 'next'), /final verdict/);
  for (const id of ['old', 'missing', 'v', null]) assert.throws(() => move('own', id), /final verdict/);

  // Include every writable column, including nullable cloud metadata. Check the trigger itself,
  // not just table constraints which would also reject some of these updates.
  const original = before.find(row => row.id === 'own');
  const fields = db.prepare('PRAGMA table_info(slips)').all().filter(f => f.name !== 'vault_id');
  for (const { name, type } of fields) {
    const value = name === 'status' ? 'approved' : type === 'TEXT' ? 'changed' : 3;
    const update = db.prepare(`UPDATE slips SET vault_id='next', ${name}=? WHERE id='own'`);
    assert.throws(() => update.run(value), /final verdict/, name);
  }
  assert.throws(() => db.exec("UPDATE slips SET vault_id='next', friend_name=NULL WHERE id='own'"), /final verdict/);
  assert.throws(() => db.exec("UPDATE slips SET vault_id='next', rowid=80 WHERE id='own'"), /final verdict/);
  assert.deepEqual(rows(), before);
  assert.equal(move('own', 'next').changes, 1);
  assert.deepEqual({ ...db.prepare("SELECT * FROM slips WHERE id='own'").get() }, { ...original, vault_id: 'next' });
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('本人驳回只入账一次，访客与体验折子不入账，批复不可覆盖', async t => {
  const { db, init } = database(t);
  await init();
  fixture(db);
  const stamp = db.prepare(`UPDATE slips SET status='vetoed', decided_ms=20,
    case_year=?, case_no=?, comment='先借一台试试。', angle_deg=-3, seal='standard'
    WHERE id=? AND status='pending'`);
  assert.equal(stamp.run(2026, 1, 'own').changes, 1);
  assert.equal(stamp.run(2026, 2, 'own').changes, 0);
  stamp.run(null, null, 'guest');
  stamp.run(null, null, 'demo');
  assert.deepEqual(db.prepare('SELECT * FROM savings').all().map(r => ({...r})),
    [{slip_id:'own', vault_id:'v', price_fen:29900, decided_ms:20}]);
  assert.throws(() => db.exec("UPDATE slips SET price_fen=200 WHERE id='own'"), /final/);
  assert.throws(() => db.exec("DELETE FROM vaults"), /FOREIGN KEY/);
});

test('冷静满 48 小时自动出柜但不自动结案，准奏不计入拦截', async t => {
  const { db, init, summary } = database(t);
  await init();
  fixture(db);
  db.exec("UPDATE slips SET status='cooling', cooled_ms=100 WHERE id='own'");
  const approve = `UPDATE slips SET status='approved', decided_ms=172800100, case_year=2026,
    case_no=1, comment='确实需要', angle_deg=6, seal='standard' WHERE id='own'`;
  assert.throws(() => db.exec(approve), /cooling/);
  assert.equal((await summary(172800099)).cooling, 1);
  assert.equal((await summary(172800100)).pending, 1);
  db.exec(approve);
  assert.equal((await summary(172800100)).intercepted, 0);
});

test('按北京时间结案月汇总，切换月份不改变历史心愿金额', async t => {
  const { db, init, summary } = database(t);
  await init();
  fixture(db);
  const jan = Date.parse('2027-01-01T00:00:00+08:00');
  db.exec("UPDATE settings SET active_vault_id='v'");
  db.prepare(`UPDATE slips SET status='vetoed', decided_ms=?, case_year=2026, case_no=42,
    comment='留给海风', angle_deg=-8, seal='standard' WHERE id='own'`).run(jan - 1);
  assert.equal((await summary(jan - 1)).intercepted, 29900);
  const next = await summary(jan);
  assert.equal(next.intercepted, 0);
  assert.equal(next.saved, 29900);
  assert.equal(next.pending, 0);
  assert.equal(next.vetoed, 1);
  assert.equal(next.vault_name, '去看海');
});

test('迁移中断整笔回滚，原数据与版本号都保留', async t => {
  const { db, init } = database(t);
  db.exec('CREATE TABLE slips(id TEXT); INSERT INTO slips VALUES (42)');
  await assert.rejects(init, /already exists/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(db.prepare('SELECT id FROM slips').get().id, '42');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='settings'").get().n, 0);
});

test('同一兑换摘要只允许一次核销，渠道限定，设置拒绝零时薪', async t => {
  const { db, init } = database(t);
  await init();
  const redeem = db.prepare('INSERT INTO redemptions(digest, channel, campaign, redeemed_ms) VALUES (?, ?, ?, ?)');
  const digest = 'a'.repeat(64);
  redeem.run(digest, 'KOL', 'demo', 123);
  assert.throws(() => redeem.run(digest, 'KOL', 'demo', 124), /UNIQUE/);
  assert.throws(() => redeem.run('b'.repeat(64), 'OTHER', 'demo', 125), /CHECK/);
  assert.throws(() => db.exec('UPDATE settings SET hourly_fen=0'), /CHECK/);
});

test('仅正式渠道可保存 86 位无填充签名，旧名单仍可不带签名', async t => {
  const { db, init } = database(t);
  await init();
  const redeem = db.prepare(`INSERT INTO redemptions(digest, channel, campaign, redeemed_ms, signature)
    VALUES (?, ?, '测试', 100, ?)`);
  const signature = Buffer.alloc(64, 251).toString('base64url');
  redeem.run('a'.repeat(64), 'XHS', signature);
  redeem.run('b'.repeat(64), 'KOL', signature);
  redeem.run('c'.repeat(64), 'TEST', null);
  assert.throws(() => redeem.run('d'.repeat(64), 'TEST', signature), /CHECK/);
  for (const invalid of ['', signature.slice(1), signature + '=', '=' + signature.slice(1)]) {
    assert.throws(() => redeem.run('e'.repeat(64), 'XHS', invalid), /CHECK/);
  }
});
