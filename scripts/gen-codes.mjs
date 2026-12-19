import { createHash, randomBytes, sign } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { digestCode, isChannel, issueCode } from '../src/domain/redemption.ts';
import { giftDigest, giftMessage } from '../src/domain/signedGift.ts';
import { loadIssuer } from './gift-key.mjs';

const digest = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const project = realpathSync(resolve(import.meta.dirname, '..'));

export async function generateBatch(channel, campaign, count, privateKey) {
  if (!isChannel(channel)) throw new Error('渠道仅支持 XHS、KOL 或 TEST。');
  if (typeof campaign !== 'string' || !/^[\p{L}\p{N}_.-]{1,64}$/u.test(campaign)) {
    throw new Error('批次名限 1 至 64 个汉字、字母、数字、点、横杠或下划线。');
  }
  if (!Number.isInteger(count) || count < 1 || count > 10000) throw new Error('每批可发 1 至 10000 份。');
  if (channel !== 'TEST' && privateKey?.asymmetricKeyType !== 'ed25519') throw new Error('正式赠码需要赠码签发私钥。');
  const batchId = randomBytes(9).toString('base64url');
  const codes = [];
  const manifest = [];
  for (let i = 0; i < count; i++) {
    if (channel !== 'TEST') {
      const token = batchId + randomBytes(15).toString('base64url');
      const hash = await giftDigest(token, digest);
      const message = giftMessage({ channel, campaign: batchId, digest: hash });
      const signature = sign(null, message, privateKey).toString('base64url');
      codes.push(channel + '-2-' + token + signature);
      manifest.push({ channel, campaign, batchId, digest: hash });
      continue;
    }
    const code = issueCode(channel, randomBytes(15));
    const entry = await digestCode(code, digest);
    if (!entry) throw new Error('生成的赠码未能通过校验。');
    codes.push(code);
    manifest.push({ ...entry, campaign });
  }
  return { codes, manifest };
}

function registerTest(manifest) {
  const path = join(project, 'src', 'billing', 'testing.json');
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
    console.log('npm run gift -- --count 10 [--channel XHS|KOL] [--campaign 首批] [--out <项目外新目录>]');
    console.log('默认生成 1 枚小红书赠码，保存至用户目录下的新文件夹。正式赠码直接签发，无需登记或重新打包。');
    console.log('开发调试可用 --channel TEST --register 登记测试摘要，仅在开发构建生效。');
    return;
  }
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '');
  const { channel = 'XHS', campaign = stamp, count = '1', out } = values;
  if (!isChannel(channel)) throw new Error('渠道仅支持 XHS、KOL 或 TEST。');
  const testing = channel === 'TEST';
  const { codes, manifest } = await generateBatch(channel, campaign, Number(count), testing ? undefined : loadIssuer());
  const dir = privateFolder(out ?? join(homedir(), '剁手审批局赠码-' + channel + '-' + stamp));
  const mode = { flag: 'wx', mode: 0o600 };
  writeFileSync(join(dir, 'codes.txt'), codes.join('\n') + '\n', mode);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', mode);
  if (testing && values.register) registerTest(manifest);
  console.log('已生成 ' + codes.length + ' 份赠码。请离线保管，勿公开上传。');
  console.log(join(dir, 'codes.txt'));
  if (!testing) console.log('已签发，可在使用本公钥的新版中离线兑换，无需重新打包。');
  else console.log(values.register ? '已登记，仅开发构建可用。' : '未登记测试摘要，暂不可用。');
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
