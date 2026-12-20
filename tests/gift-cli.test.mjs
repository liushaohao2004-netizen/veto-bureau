import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

test('从其他目录交互发码，错数可重试，明码只写入项目外，摘要在服务端登记', t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'veto-gift-'));
  let db;
  t.after(() => { db?.close(); temp.remove(); });
  const dbPath = join(temp.path, 'test.sqlite');
  const run = input => spawnSync(process.execPath,
    [resolve(import.meta.dirname, '../scripts/gen-codes.mjs'), '--interactive', temp.path],
    { cwd: temp.path, input, encoding: 'utf8', timeout: 5000,
      env: { ...process.env, HOME: temp.path, USERPROFILE: temp.path, DB_PATH: dbPath } });
  assert.equal(run('\n').status, 0);
  assert.equal(readdirSync(temp.path).length, 0);
  const result = run('0\n1.5\n10001\n3\n');
  assert.equal(result.status, 0, result.stderr);
  const dir = temp.path;
  const [name] = readdirSync(dir).filter(file => file.endsWith('.txt'));
  const codes = readFileSync(join(dir, name), 'utf8').trim().split(/\r?\n/);
  assert.equal(new Set(codes).size, 3);
  assert.ok(codes.every(code => !result.stdout.includes(code) && !result.stderr.includes(code)));
  db = new DatabaseSync(dbPath);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM redemption_codes WHERE status='unused'").get().n, 3);
  assert.ok(codes.every(code => !readFileSync(dbPath).includes(code)));
});

test('服务端 CLI 禁止把赠码导出到仓库根目录、子目录或相对路径', t => {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'bureau-out-'));
  t.after(() => tmp.remove());
  const root = join(tmp.path, 'project');
  const server = join(root, 'server');
  mkdirSync(join(server, 'scripts'), { recursive: true });
  mkdirSync(join(server, 'src'));
  for (const file of ['app.config.ts', 'server/package.json', 'server/scripts/issue-codes.mjs',
    ...['codes', 'db', 'input', 'identity'].map(name => 'server/src/' + name + '.ts')]) {
    copyFileSync(resolve(import.meta.dirname, '..', file), join(root, file));
  }
  for (const out of [root, join(server, 'src'), '.']) {
    const result = spawnSync(process.execPath, [join(server, 'scripts', 'issue-codes.mjs'),
      '--channel', 'XHS', '--campaign', 'test', '--count', '1', '--out', out], {
      cwd: tmp.path, encoding: 'utf8', env: { ...process.env, DB_PATH: join(tmp.path, 'test.sqlite') },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /仓库外/);
  }
  assert.ok(!readdirSync(tmp.path, { recursive: true }).some(file => /\.(txt|sqlite)$/.test(file)));
});

test('Cloudflare 交互发码校验渠道/活动名/数量并支持回车安全取消', t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'veto-cf-gift-'));
  t.after(() => temp.remove());
  const result = spawnSync(
    process.execPath,
    [resolve(import.meta.dirname, '../scripts/gen-codes.mjs'), '--interactive', '--cf', temp.path],
    {
      cwd: temp.path,
      input: '9\n1\nbad campaign\nspring_01\n0\n10001\n\n',
      encoding: 'utf8',
      timeout: 5000,
      env: { ...process.env, HOME: temp.path, USERPROFILE: temp.path },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /请输入 1、2、3/);
  assert.match(result.stdout, /活动名仅支持/);
  assert.match(result.stdout, /1 至 10000/);
  assert.match(result.stdout, /已取消发码/);
  assert.equal(readdirSync(temp.path).length, 0);
});
