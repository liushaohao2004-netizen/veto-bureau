import { createHash, randomBytes, sign } from 'node:crypto';
import { digestCode, isChannel, issueCode } from '../src/domain/redemption.ts';
import { giftDigest, giftMessage } from '../src/domain/signedGift.ts';

const digest = async value => createHash('sha256').update(value, 'utf8').digest('hex');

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
