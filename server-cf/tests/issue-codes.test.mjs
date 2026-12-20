import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { issueCodes } from '../scripts/issue-codes-d1.mjs';

function fixture(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), '发码 测试-'));
  t.after(() => temp.remove());
  const args = ['--channel', 'XHS', '--campaign', '春季', '--count', '3', '--out', temp.path];
  return { out: temp.path, args };
}

test('默认仅写本地 D1，确认成功后才导出明码，SQL 只含对应摘要', t => {
  const { out, args } = fixture(t);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  issueCodes(args, (_cmd, argv) => {
    assert.ok(argv.includes('--local') && !argv.includes('--remote'));
    assert.deepEqual(argv.slice(argv.indexOf('wrangler'), argv.indexOf('wrangler') + 4),
      ['wrangler', 'd1', 'execute', 'veto-bureau-db']);
    assert.ok(argv.includes('--json'));
    assert.ok(!readdirSync(out).some(name => name.endsWith('.txt')));
    const sql = readFileSync(argv[argv.indexOf('--file') + 1], 'utf8');
    assert.ok(!sql.includes('DS2-'));
    db.exec(sql);
    return JSON.stringify([{ success: true, results: [], meta: { duration: 1 } }]);
  });
  const files = readdirSync(out);
  assert.equal(files.length, 1);
  assert.ok(files[0].endsWith('.txt'));
  const codes = readFileSync(join(out, files[0]), 'utf8').trim().split('\n');
  assert.equal(codes.length, 3);
  assert.equal(new Set(codes).size, 3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM redemption_codes').get().n, 3);
  for (const code of codes) {
    assert.ok(/^DS2(?:-[23456789A-HJ-NP-Z]{6}){4}$/.test(code));
    const digest = createHash('sha256').update(code).digest('hex');
    const row = db.prepare('SELECT channel,campaign FROM redemption_codes WHERE code_hash=?').get(digest);
    assert.deepEqual({ ...row }, { channel: 'XHS', campaign: '春季' });
  }
});

test('只有显式 --remote 使用远程库，最大批次每条 SQL 不超过 100 KB', t => {
  const { out } = fixture(t);
  const campaign = String.fromCodePoint(0x20000).repeat(64);
  issueCodes(['--channel', 'GIFT', '--campaign', campaign, '--count', '10000', '--out', out, '--remote'],
    (_cmd, argv) => {
      assert.ok(argv.includes('--remote') && !argv.includes('--local'));
      const sql = readFileSync(argv[argv.indexOf('--file') + 1], 'utf8');
      for (const statement of sql.split(';')) assert.ok(Buffer.byteLength(statement) <= 100000);
      assert.equal(sql.match(/'[a-f0-9]{64}'/g)?.length, 10000);
      return JSON.stringify([{ success: true, results: [{ 'Total queries executed': 50 }],
        meta: { rows_written: 20000 } }]);
    });
  const [file] = readdirSync(out);
  const codes = readFileSync(join(out, file), 'utf8').trim().split('\n');
  assert.equal(new Set(codes).size, 10000);
});

test('Wrangler 失败或没有成功回执时均清理 SQL，不导出明码', t => {
  const { out, args } = fixture(t);
  for (const result of [null, '', '[]', '[{"success":true},{"success":false}]']) {
    let called = false;
    assert.throws(() => issueCodes([...args, '--local'], () => {
      called = true;
      if (result === null) throw new Error('Wrangler failed');
      return result;
    }));
    assert.ok(called);
    assert.deepEqual(readdirSync(out), []);
  }
});

test('拒绝非法发码参数、仓库内目录、链接回仓库的路径和无效输出目录', t => {
  const { out, args } = fixture(t);
  const root = join(import.meta.dirname, '../..');
  const link = join(out, 'repo');
  try {
    symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    // Restricted CI hosts may forbid links. Model the same physical path at the filesystem boundary.
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    mkdirSync(link);
    const resolve = realpathSync.native;
    t.mock.method(realpathSync, 'native', path => resolve(path === link ? root : path));
  }
  for (const invalid of [
    ['--local', '--remote'], ['--channel', 'OTHER'], ['--campaign', "x' OR 1=1"],
    ['--count', '10001'], ['--count', '0'], ['--count', '1.1'],
    ['--out', '.'], ['--out', root], ['--out', import.meta.dirname], ['--out', link],
    ['--out', join(out, 'missing')], ['--out', import.meta.filename],
  ]) {
    let called = false;
    assert.throws(() => issueCodes([...args, ...invalid], () => { called = true; }));
    assert.equal(called, false);
  }
  assert.deepEqual(readdirSync(out), ['repo']);
});

test('远程 --file 输出含 Wrangler 上传进度前缀时仍能正常解析并导出明码', t => {
  const { out, args } = fixture(t);
  const prefix = [
    '├ Checking if file needs uploading',
    '│',
    '├ 🌀 Uploading 04f53313-cfea-4e89-a65d-06a495973da0.1ef6197a964b1c42.sql',
    '│ 🌀 Uploading complete.',
    '│',
    '',
  ].join('\n');

  for (const bad of ['not-json', JSON.stringify([{ success: false }])]) {
    assert.throws(() => issueCodes([...args, '--remote'], () => prefix + bad));
    assert.deepEqual(readdirSync(out), []);
  }

  const { name, count } = issueCodes([...args, '--remote'], () =>
    prefix + JSON.stringify([{ success: true, results: [{ 'Total queries executed': 1 }], meta: { changes: 3 } }]));
  assert.equal(count, 3);
  assert.deepEqual(readdirSync(out), [name]);
  const codes = readFileSync(join(out, name), 'utf8').trim().split('\n');
  assert.equal(new Set(codes).size, 3);
});

test('允许导出到项目根目录受 gitignore 保护的「正式赠码」目录', t => {
  const allowedDir = join(import.meta.dirname, '../../正式赠码');
  mkdirSync(allowedDir, { recursive: true });
  let created;
  t.after(() => {
    if (created) try { unlinkSync(join(allowedDir, created)); } catch {}
  });
  const { name, count } = issueCodes(
    ['--channel', 'XHS', '--campaign', 'dir_check', '--count', '2', '--out', allowedDir, '--local'],
    () => JSON.stringify([{ success: true, results: [{ 'Total queries executed': 1 }], meta: { changes: 2 } }]),
  );
  created = name;
  assert.equal(count, 2);
  const codes = readFileSync(join(allowedDir, name), 'utf8').trim().split('\n');
  assert.equal(new Set(codes).size, 2);
});
