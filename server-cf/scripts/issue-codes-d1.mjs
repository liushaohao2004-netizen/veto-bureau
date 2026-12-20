import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { randomCode } from '../src/identity.ts';

const worker = realpathSync.native(join(import.meta.dirname, '..'));
const project = existsSync(join(worker, '../app.config.ts')) ? dirname(worker) : worker;
const allowedGiftDir = join(project, '正式赠码');

function validOutputDir(path) {
  if (!path || !isAbsolute(path)) throw new Error();
  const directory = realpathSync.native(path);
  const rel = relative(project, directory);
  const inside = !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
  const sameAllowed = process.platform === 'win32'
    ? directory.toLowerCase() === allowedGiftDir.toLowerCase()
    : directory === allowedGiftDir;
  if (!statSync(directory).isDirectory() || (inside && !sameAllowed)) {
    throw new Error();
  }
  return directory;
}

function importSql(codes, channel, campaign) {
  // Each statement stays below D1's 100 KB limit even for 64 four-byte characters.
  const statements = [];
  for (let i = 0; i < codes.length; i += 200) {
    const rows = codes.slice(i, i + 200).map(code => {
      const hash = createHash('sha256').update(code).digest('hex');
      return "('" + hash + "','" + channel + "','" + campaign + "')";
    });
    statements.push('INSERT INTO redemption_codes(code_hash,channel,campaign) VALUES ' + rows.join(',') + ';');
  }
  return statements.join('\n');
}

export function parseWranglerResults(output) {
  const trimmed = output.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Wrangler 4 remote --file writes upload progress lines to stdout before the trailing JSON array.
    const match = /(?:^|\r?\n)(\[\s*\{[\s\S]*\])\s*$/.exec(trimmed);
    if (!match) throw new Error();
    return JSON.parse(match[1]);
  }
}

function execute(file, remote, run) {
  const args = ['--no-install', 'wrangler', 'd1', 'execute', 'veto-bureau-db',
    remote ? '--remote' : '--local', '--file', file, '--yes', '--json'];
  // Invoke npx without a shell, including for Windows paths with spaces and metacharacters.
  let command = 'npx';
  if (process.platform === 'win32') {
    command = process.execPath;
    const bin = process.env.npm_execpath ? dirname(process.env.npm_execpath)
      : join(dirname(command), 'node_modules/npm/bin');
    args.unshift(join(bin, 'npx-cli.js'));
  }
  const output = run(command, args, { cwd: worker, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
  const results = parseWranglerResults(output);
  if (!Array.isArray(results) || !results.length || !results.every(result => result && result.success === true)) {
    throw new Error();
  }
}

export function issueCodes(args, run = execFileSync) {
  const { values } = parseArgs({ args, options: {
    channel: { type: 'string' }, campaign: { type: 'string' },
    count: { type: 'string' }, out: { type: 'string' },
    local: { type: 'boolean' }, remote: { type: 'boolean' },
  } });
  const { channel, campaign, local, remote } = values;
  const count = Number(values.count);
  if ((local && remote) || !['XHS', 'KOL', 'GIFT'].includes(channel)
    || !/^[\p{L}\p{N}._-]{1,64}$/u.test(campaign ?? '')
    || !/^[1-9]\d{0,4}$/.test(values.count ?? '') || count > 10000) throw new Error();

  const directory = validOutputDir(values.out);
  const codes = Array.from({ length: count }, () => 'DS2-' + randomCode());
  const id = randomUUID();
  const sql = join(directory, '.veto-' + id + '.sql');
  const file = openSync(sql, 'wx', 0o600);
  try {
    try { writeFileSync(file, importSql(codes, channel, campaign)); }
    finally { closeSync(file); }
    execute(sql, remote, run);
  } finally {
    unlinkSync(sql);
  }
  const name = '赠码-' + channel + '-' + (remote ? '正式' : '本地') + '-' + Date.now() + '-' + id + '.txt';
  writeFileSync(join(validOutputDir(directory), name), codes.join('\n') + '\n',
    { flag: 'wx', mode: 0o600, flush: true });
  return { name, count };
}

if (import.meta.main) {
  try {
    const { name, count } = issueCodes(process.argv.slice(2));
    console.log('已签发 ' + count + ' 枚，文件名为 ' + name);
  } catch {
    console.error('发码未完成，请核对参数、可写目录（项目外或项目内「正式赠码」目录）、Wrangler 登录状态和 D1 迁移。请勿分发未确认的批次。');
    console.error('用法 npm run gift -- --channel XHS --campaign spring --count 20 --out <已有目录的绝对路径> [--local|--remote]');
    process.exitCode = 1;
  }
}
