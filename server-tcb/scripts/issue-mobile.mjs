import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs, parseEnv } from 'node:util';

const project = realpathSync.native(join(import.meta.dirname, '../..'));
const privateDir = join(project, '正式赠码');
const channels = ['XHS', 'KOL', 'GIFT'];
const campaignName = /^[\p{L}\p{N}._-]{1,64}$/u;
const countInput = /^(?:[1-9]\d{0,3}|10000)$/;
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function resolveCli(path) {
  const bin = join('@cloudbase', 'cli', 'bin', 'tcb');
  const candidate = path ?? join(project, 'server-tcb/node_modules', bin);
  if (!isAbsolute(candidate) || !statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('CloudBase CLI 未安装');
  }
  const real = realpathSync.native(candidate);
  if (/\.(?:cmd|bat|ps1|exe)$/i.test(real) || (!path && !real.endsWith(sep + bin))) {
    throw new Error('需要 CloudBase CLI 的 Node 入口');
  }
  return real;
}

function outputDir(out = privateDir) {
  if (!isAbsolute(out)) throw new Error('需要绝对路径');
  if (!lstatSync(out).isDirectory()) throw new Error('输出目录不能是文件、符号链接或联接点');
  const dir = realpathSync.native(out);
  const rel = relative(project, dir);
  const inside = !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
  if (relative(out, dir) || dirname(dir) === dir || (inside && relative(privateDir, dir))) {
    throw new Error('仅允许项目根目录的「正式赠码」或项目外的独立目录');
  }
  accessSync(dir, constants.W_OK);
  return dir;
}

function newCode() {
  const chars = Array.from(randomBytes(24), n => alphabet[n & 31]).join('');
  return 'DS2T-' + chars.match(/.{6}/g).join('-');
}

function importSql(batch, channel, campaign) {
  const rows = batch.map(code => "('" + createHash('sha256').update(code).digest('hex') + "')");
  return 'WITH issued AS (INSERT INTO veto_bureau_mobile.redemption_codes(code_hash,channel,campaign) ' +
    "SELECT code_hash,'" + channel + "','" + campaign + "' FROM (VALUES " + rows.join(',') +
    ') AS batch(code_hash) RETURNING 1) SELECT count(*) AS issued_count FROM issued';
}

function confirm(output, expected) {
  const { data, error } = JSON.parse(output);
  if (error || !data || data.Error || (data.Rows != null && !Array.isArray(data.Rows))) {
    throw new Error('未收到有效回执');
  }
  let count = data.AffectedRows;
  if (data.Rows?.length) {
    if (data.Rows.length !== 1) throw new Error('未收到有效回执');
    const row = typeof data.Rows[0] === 'string' ? JSON.parse(data.Rows[0]) : data.Rows[0];
    if (!Array.isArray(row) || row.length !== 1) throw new Error('未收到有效回执');
    count = row[0];
  }
  if (count !== expected && count !== String(expected)) throw new Error('回执数量不符');
}

export function issueMobile(args, {
  config = new URL('../.env.mobile', import.meta.url), cli = process.env.TCB_CLI_PATH, run = execFileSync,
} = {}) {
  const { values } = parseArgs({ args, options: {
    channel: { type: 'string' }, campaign: { type: 'string' }, count: { type: 'string' }, out: { type: 'string' },
  } });
  const { channel, campaign, out } = values;
  if (!channels.includes(channel) || !campaignName.test(campaign ?? '') ||
    !countInput.test(values.count ?? '')) throw new Error('参数有误');
  const { VB_MOBILE_ENV_ID: envId } = parseEnv(readFileSync(config, 'utf8'));
  if (!/^[a-z0-9][a-z0-9-]{3,63}$/.test(envId ?? '')) throw new Error('环境未配置');
  const script = resolveCli(cli);
  if (out === undefined && !lstatSync(privateDir, { throwIfNoEntry: false })) mkdirSync(privateDir, { mode: 0o700 });
  const dir = outputDir(out);
  const count = Number(values.count);
  const codes = Array.from({ length: count }, newCode);
  // Leave room for Windows paths and Unicode metadata within CreateProcess's limit.
  for (let i = 0; i < count; i += 200) {
    const batch = codes.slice(i, i + 200);
    const sql = importSql(batch, channel, campaign);
    const receipt = run(process.execPath, [script, 'db', 'execute', '-e', envId, '--sql', sql, '--json'], {
      cwd: project, encoding: 'utf8', stdio: 'pipe', windowsHide: true, timeout: 60000,
    });
    confirm(receipt, batch.length);
  }
  const name = '赠码-腾讯云-' + channel + '-' + Date.now() + '-' + randomUUID() + '.txt';
  writeFileSync(join(outputDir(dir), name), codes.join('\n') + '\n', { flag: 'wx', mode: 0o600, flush: true });
  return { name, count, dir };
}

async function interactive() {
  console.log('目标为腾讯云审批局正式库，仅签发 DS2T 新码。');
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const lines = input[Symbol.asyncIterator]();
  async function ask(prompt, valid) {
    for (;;) {
      process.stdout.write(prompt);
      const { value, done } = await lines.next();
      if (done) return null;
      if (valid(value.trim())) return value.trim();
      console.log('输入有误，请重试。');
    }
  }
  try {
    const number = await ask('渠道 [1 小红书 / 2 达人 / 3 赠送]，默认 1：', s => /^[123]?$/.test(s));
    if (number === null) return;
    const campaign = await ask('活动名（最多 64 字，回车自动生成）：', s => !s || campaignName.test(s));
    if (campaign === null) return;
    const count = await ask('数量（1 至 10000，回车取消）：', s => !s || countInput.test(s));
    if (!count) return;
    return ['--channel', channels[Number(number || '1') - 1],
      '--campaign', campaign || 'mobile-' + Date.now(), '--count', count];
  } finally {
    input.close();
  }
}

if (import.meta.main) {
  try {
    const options = process.argv.slice(2);
    const args = options.length === 1 && options[0] === '--interactive' ? await interactive() : options;
    if (args) {
      const { count, dir, name } = issueMobile(args);
      console.log('签发完成，共 ' + count + ' 枚。请妥善保管文件。\n' + join(dir, name));
    } else console.log('已取消发码。');
  } catch {
    console.error('未完成签发。请检查腾讯云登录、环境配置和输出目录。已提交的批次可能部分入库，请核对后再试，勿分发未确认的文件。');
    process.exitCode = 1;
  }
}
