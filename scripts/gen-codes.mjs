import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { digestCode, isChannel, issueCode } from '../src/domain/redemption.ts';

const digest = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const project = realpathSync(resolve(import.meta.dirname, '..'));

export async function generateBatch(channel, campaign, count) {
  if (!isChannel(channel)) throw new Error('渠道仅支持 XHS、KOL 或 TEST。');
  if (typeof campaign !== 'string' || !/^[\p{L}\p{N}_.-]{1,64}$/u.test(campaign)) {
    throw new Error('批次名限 1 至 64 个汉字、字母、数字、点、横杠或下划线。');
  }
  if (!Number.isInteger(count) || count < 1 || count > 10000) throw new Error('每批可发 1 至 10000 份。');
  const codes = [];
  const manifest = [];
  for (let i = 0; i < count; i++) {
    const code = issueCode(channel, randomBytes(15));
    const entry = await digestCode(code, digest);
    if (!entry) throw new Error('生成的赠码未能通过校验。');
    codes.push(code);
    manifest.push({ ...entry, campaign });
  }
  return { codes, manifest };
}

function register(channel, manifest) {
  const filename = channel === 'TEST' ? 'testing.json' : 'issued.json';
  const path = join(project, 'src', 'billing', filename);
  const existing = JSON.parse(readFileSync(path, 'utf8'));
  const all = existing.concat(manifest);
  const digests = new Set(all.map(item => item.digest));
  if (digests.size !== all.length) throw new Error('名单里有重复摘要，本次未更新。');
  // Publish a full file in one rename, never a partial JSON document.
  const temp = path + '.new';
  writeFileSync(temp, JSON.stringify(all, null, 2) + '\n', { flag: 'wx' });
  renameSync(temp, path);
}

function privateFolder(out) {
  if (!out) throw new Error('请指定项目外的新目录存放赠码。');
  const path = resolve(out);
  const parent = realpathSync(dirname(path));
  const dir = join(parent, basename(path));
  const rel = relative(project, dir);
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) {
    throw new Error('明码必须保存在项目之外。');
  }
  mkdirSync(dir, { mode: 0o700 });
  return dir;
}

async function main() {
  const { values } = parseArgs({
    options: {
      channel: { type: 'string' }, campaign: { type: 'string' },
      count: { type: 'string' }, out: { type: 'string' },
      register: { type: 'boolean' }, help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log('node scripts/gen-codes.mjs --channel XHS --campaign 首批 --count 10 --out <项目外新目录> [--register]');
    console.log('上级目录须存在。输出 codes.txt 和顺序对应的 manifest.json。加 --register 将摘要并入发行或开发名单，重新打包后生效。');
    return;
  }
  const { channel, campaign, count, out } = values;
  const { codes, manifest } = await generateBatch(channel, campaign, Number(count));
  const dir = privateFolder(out);
  const mode = { flag: 'wx', mode: 0o600 };
  writeFileSync(join(dir, 'codes.txt'), codes.join('\n') + '\n', mode);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', mode);
  if (values.register) register(channel, manifest);
  console.log('已生成 ' + codes.length + ' 份赠码。请离线保管明码。');
  console.log(values.register ? '摘要已登记，请重新打包。' : '摘要尚未登记，赠码暂不可用。');
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
