import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync, mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, realpathSync,
  renameSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { issueMobile } from '../scripts/issue-mobile.mjs';

function fixture(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), '腾讯发码测试-'));
  t.after(() => temp.remove());
  const out = join(temp.path, '私人目录 & test');
  mkdirSync(out, { mode: 0o700 });
  const config = join(temp.path, '.env.mobile');
  writeFileSync(config, 'VB_MOBILE_ENV_ID=example-abcdef01\n');
  const cli = join(temp.path, 'tcb');
  writeFileSync(cli, 'throw new Error("test CLI cannot execute")');
  const args = ['--channel', 'XHS', '--campaign', '春季测试_1', '--out', out, '--count', '3'];
  return { args, out, options: { config, cli } };
}

// Load a disposable project copy so a default-path test can never issue to the actual project.
async function temporaryProject(t) {
  const { out, options } = fixture(t);
  const root = join(out, '..', '测试项目');
  const scripts = join(root, 'server-tcb', 'scripts');
  mkdirSync(scripts, { recursive: true });
  const entry = join(scripts, 'issue-mobile.mjs');
  copyFileSync(new URL('../scripts/issue-mobile.mjs', import.meta.url), entry);
  const { issueMobile: issue } = await import(pathToFileURL(entry).href);
  return { issue, args: ['--channel', 'GIFT', '--campaign', 'test', '--count', '1'],
    options, out, root, dir: join(root, '正式赠码') };
}

test('默认仅写项目根目录的正式赠码，保留原文件，拒绝其他项目内位置', async t => {
  const { issue, args, options, root, dir } = await temporaryProject(t);
  let calls = 0;
  options.run = () => {
    assert.equal(readdirSync(dir).length, calls++);
    return '{"data":{"AffectedRows":1}}';
  };
  const first = issue(args, options);
  const second = issue(args, options);
  assert.equal(first.dir, realpathSync.native(dir));
  assert.deepEqual(readdirSync(dir).sort(), [first.name, second.name].sort());
  const child = join(dir, '其他');
  mkdirSync(child);
  for (const target of [root, join(root, 'server-tcb'), child]) {
    assert.throws(() => issue([...args, '--out', target], options));
  }
  assert.equal(calls, 2);
});

test('提交前和回执后均拒绝默认路径上的联接点或其他非普通目录', async t => {
  for (const before of [true, false]) {
    const { issue, args, options, out, dir } = await temporaryProject(t);
    function redirect() {
      try {
        symlinkSync(out, dir, process.platform === 'win32' ? 'junction' : 'dir');
      } catch (err) {
        if (process.platform !== 'win32' || err.code !== 'EPERM') throw err;
        t.diagnostic('沙盒禁止创建联接点，本次用普通文件验证非目录拦截。');
        writeFileSync(dir, '', { flag: 'wx' });
      }
    }
    if (before) redirect();
    let called = false;
    options.run = () => {
      called = true;
      renameSync(dir, dir + '-原目录');
      redirect();
      return '{"data":{"AffectedRows":1}}';
    };
    assert.throws(() => issue(args, options), /输出目录不能是/);
    assert.equal(called, !before);
    assert.deepEqual(readdirSync(out), []);
  }
});

test('腾讯云新码只提交摘要，校验回执后才写出，SQL 在隔离 PG 可执行', async t => {
  const { args, out, options } = fixture(t);
  let sql;
  const result = issueMobile(args, { ...options, run(command, argv, settings) {
    assert.equal(command, process.execPath);
    assert.equal(argv[0], realpathSync.native(options.cli));
    assert.deepEqual(argv.slice(1, 6), ['db', 'execute', '-e', 'example-abcdef01', '--sql']);
    assert.equal(argv.at(-1), '--json');
    assert.ok(!settings.shell && settings.windowsHide);
    assert.deepEqual(readdirSync(out), []);
    sql = argv[6];
    assert.ok(!sql.includes('DS2'));
    return JSON.stringify({ data: { Rows: ['["3"]'], AffectedRows: 1 } });
  } });
  assert.equal(result.count, 3);
  assert.deepEqual(readdirSync(out), [result.name]);
  const codes = readFileSync(join(out, result.name), 'utf8').trim().split(/\r?\n/);
  assert.equal(new Set(codes).size, 3);
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated');
  const init = readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8');
  await db.exec(init.replaceAll(/\bveto_bureau\b/g, 'veto_bureau_mobile'));
  const { rows: [confirmation] } = await db.query(sql);
  assert.equal(Number(Object.values(confirmation)[0]), 3);
  for (const code of codes) {
    assert.ok(/^DS2T(?:-[23456789A-HJ-NP-Z]{6}){4}$/.test(code));
    const hash = createHash('sha256').update(code).digest('hex');
    const { rows } = await db.query(
      'SELECT channel,campaign,status FROM veto_bureau_mobile.redemption_codes WHERE code_hash=$1', [hash]);
    assert.deepEqual(rows, [{ channel: 'XHS', campaign: '春季测试_1', status: 'unused' }]);
  }
});

test('分批校验计数，兼容行数组和受影响行数，命令行长度受限', t => {
  const { args, out, options } = fixture(t);
  let calls = 0;
  const result = issueMobile([...args, '--count', '10000', '--campaign', '旅'.repeat(64)], {
    ...options, run(_cmd, argv) {
      calls++;
      assert.ok(argv.join(' ').length < 24000);
      const count = argv[6].match(/'[0-9a-f]{64}'/g).length;
      assert.equal(readdirSync(out).length, 0);
      return JSON.stringify({ data: calls % 2 === 0 ? { Rows: [[String(count)]] } : { AffectedRows: count } });
    },
  });
  assert.ok(calls > 1);
  assert.equal(result.count, 10000);
  assert.equal(new Set(readFileSync(join(out, result.name), 'utf8').trim().split(/\r?\n/)).size, 10000);
});

test('CLI 出错、响应缺失、行数不符或后续批次失败均不导出', t => {
  const { args, out, options } = fixture(t);
  for (const response of [
    '', '{}', '{"data":{"Rows":[["2"]],"AffectedRows":200}}', '{"data":{"AffectedRows":0}}',
    '{"data":{"Rows":{},"AffectedRows":200}}', '{"data":{"Error":true,"AffectedRows":200}}', null,
  ]) {
    let calls = 0;
    assert.throws(() => issueMobile([...args, '--count', '999'], {
      ...options, run(_cmd, argv) {
        if (++calls === 1) return JSON.stringify({ data: { AffectedRows: argv[6].match(/'[0-9a-f]{64}'/g).length } });
        if (response === null) throw new Error('offline');
        return response;
      },
    }));
    assert.equal(calls, 2);
    assert.deepEqual(readdirSync(out), []);
  }
});

test('拒绝参数注入、仓库内目录、相对目录和无效环境，取消操作不需云登录', t => {
  const { args, out, options } = fixture(t);
  let called = false;
  options.run = () => { called = true; };
  for (const extra of [
    ['--campaign', "test'"], ['--channel', 'TEST'], ['--count', '10001'], ['--count', '0'],
    ['--env', 'arbitrary'], ['--out', '.'], ['--out', import.meta.dirname], ['--out', join(out, 'missing')],
  ]) assert.throws(() => issueMobile([...args, ...extra], options));
  writeFileSync(options.config, 'VB_MOBILE_ENV_ID=--other');
  assert.throws(() => issueMobile(args, options));
  assert.equal(called, false);
  assert.deepEqual(readdirSync(out), []);
  const cancel = spawnSync(process.execPath, [join(import.meta.dirname, '../scripts/issue-mobile.mjs'), '--interactive'],
    { encoding: 'utf8', input: '\n\n\n', env: { ...process.env, TCB_CLI_PATH: options.cli } });
  assert.equal(cancel.status, 0);
  assert.ok(cancel.stdout.includes('已取消'));
});
