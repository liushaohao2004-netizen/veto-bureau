import { strict as assert } from 'node:assert';
import { createHash, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import { createBillingProvider } from './legacy-billing.ts';
import { issueCode, digestCode } from '../src/domain/redemption.ts';
import { generateBatch } from './legacy-batch.mjs';
import { connect } from './connect.mjs';

const digest = async s => createHash('sha256').update(s, 'utf8').digest('hex');
const campaign = '辞旧迎新_一月';

async function oldBatch(channel, count) {
  const codes = Array.from({ length: count }, () => issueCode(channel, randomBytes(15)));
  const manifest = await Promise.all(codes.map(async code => ({ ...await digestCode(code, digest), campaign })));
  return { codes, manifest };
}

test('V1 历史格式 · 同一发行包先装后发，空名单可离线兑换后续两批，并在重启后核验', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const catalog = Object.freeze({ issued: Object.freeze([]), publicKey: publicKey.export({ format: 'jwk' }).x });
  const db = await connect(t);
  const app = createBillingProvider(db, digest, catalog);
  assert.equal(await app.hasLifetime(), false);
  for (const channel of ['XHS', 'KOL']) {
    const { codes, manifest } = await generateBatch(channel, campaign, 2, privateKey);
    assert.match(codes[0], new RegExp('^' + channel + '-2-[A-Za-z0-9_-]{118}$'));
    assert.notEqual(codes[0], codes[1]);
    const input = codes[0].slice(0, 58) + '\r\n ' + codes[0].slice(58);
    const outcomes = await Promise.all([app.redeem(input), app.redeem(codes[0])]);
    assert.deepEqual(outcomes.sort(), ['already_used', 'granted']);
    const row = await db.getFirstAsync('SELECT * FROM redemptions WHERE channel=?', channel);
    assert.equal(row.digest, manifest[0].digest);
    assert.equal(row.campaign, manifest[0].batchId);
    assert.equal(row.signature.length, 86);
    const expectedDigest = await digest('veto-bureau/redeem/v2|' + codes[0].slice(6, 38));
    const message = Buffer.from(['veto-bureau/lifetime/v2', channel, codes[0].slice(6, 18), expectedDigest].join('|'));
    assert.equal(row.digest, expectedDigest);
    assert.ok(verify(null, message, publicKey, Buffer.from(row.signature, 'base64url')));
    assert.ok(!JSON.stringify([row,manifest]).includes(codes[0].slice(18,38)));
    assert.equal(await createBillingProvider(db, digest, catalog).restore(), 'granted');
  }
});

test('V1 历史格式 · 拒绝外部签发、改渠道、改批次、改随机体、改签名、非规范编码及测试签名码', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const db = await connect(t);
  const catalog = { issued: [], publicKey: publicKey.export({ format: 'jwk' }).x };
  const app = createBillingProvider(db, digest, catalog);
  const { codes: [code] } = await generateBatch('KOL', campaign, 1, privateKey);
  const other = await generateBatch('KOL', campaign, 1, generateKeyPairSync('ed25519').privateKey);
  const flip = at => code.slice(0, at) + (code[at] === 'A' ? 'B' : 'A') + code.slice(at + 1);
  for (const input of [
    other.codes[0], code.replace('KOL','TEST'), code.replace('KOL','XHS'), code.replace('-2-', '-3-'),
    flip(6), flip(18), flip(38), code.slice(0,-1)+'B', code.slice(0,-1), code+'A', ' '.repeat(200)+code,
  ]) assert.equal(await app.redeem(input), 'invalid');
  assert.equal(await createBillingProvider(db, digest, { issued: [] }).redeem(code), 'invalid');
  assert.equal(await db.getFirstAsync('SELECT * FROM redemptions'), null);
});

test('V1 历史格式 · 重启及刷新时不信任损坏的本机凭据，重新输入原赠码可修复，清空后权益消失', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const db = await connect(t);
  const catalog = { issued: [], publicKey: publicKey.export({ format: 'jwk' }).x };
  const app = createBillingProvider(db, digest, catalog);
  const { codes: [code] } = await generateBatch('XHS', campaign, 1, privateKey);
  assert.equal(await app.redeem(code), 'granted');
  for (const mutation of ["channel='KOL'", "campaign='坏批次'", 'redeemed_ms=0', 'signature=NULL',
    "signature=replace(hex(zeroblob(43)),'0','A')"]) {
    await db.runAsync('UPDATE redemptions SET ' + mutation);
    assert.equal(await app.hasLifetime(), false);
    assert.equal(await createBillingProvider(db, digest, catalog).restore(), 'unavailable');
    assert.equal(await app.redeem(code), 'granted');
  }
  assert.equal(await app.redeem(code), 'already_used');
  await db.runAsync('DELETE FROM redemptions');
  assert.equal(await app.hasLifetime(), false);
});

// Compute the expected bit stream independently of the app and the generator.
test('V1 历史格式 · 赠码按高位优先切成 24 个 Crockford 字符，校验低 20 位，固定域分隔后摘要', async () => {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const bytes = Uint8Array.from({ length: 15 }, (_, i) => i * 17);
  const groups = [...bytes].map(n => n.toString(2).padStart(8,'0')).join('').match(/.{5}/g);
  const body = groups.map(bits => alphabet[parseInt(bits,2)]).join('');
  for (const channel of ['XHS', 'KOL', 'TEST']) {
    const base = channel + '-' + body;
    const checksum = [15,10,5,0].map(shift => alphabet[(crc32(base) >>> shift) & 31]).join('');
    const expected = await digest('veto-bureau/redeem/v1|' + base + '-' + checksum);
    const code = issueCode(channel, bytes);
    assert.equal(code, [channel, ...body.match(/.{6}/g), checksum].join('-'));
    assert.deepEqual(await digestCode(code.toLowerCase().replaceAll('-', '\t \n'), digest), { digest: expected, channel });
    assert.deepEqual(await digestCode(code.replaceAll('-', ''), digest), { digest: expected, channel });
  }
  assert.throws(() => issueCode('OTHER', bytes));
  assert.throws(() => issueCode('TEST', new Uint8Array(16)));
});

test('V1 历史格式 · 未知渠道、错校验、易混淆字符及非 ASCII 都在摘要前截断', async () => {
  const code = issueCode('XHS', new Uint8Array(15));
  const checksumError = code.slice(0,-1) + (code.endsWith('0') ? '1' : '0');
  for (const bad of [
    '', code.slice(1), code + '1', code.replace('XHS','XH'), code.replace('XHS','KOL'), checksumError,
    ...['I','U','O','L','０','。','\u3000','\u0000','_',':'].map(mark => code.replace('0', mark)),
  ]) {
    assert.equal(await digestCode(bad, () => assert.fail('无效码不应计算摘要')), null);
  }
});

test('V1 历史格式 · 批量发码只保留渠道和批次对应的摘要，不输出明码', async () => {
  for (const [channel, tag, count] of [
    ['TEST', campaign, 0], ['KOL', '', 1], ['KOL', '坏\n批次', 1], ['BAD', campaign, 1], ['XHS', campaign, 1.5],
  ]) await assert.rejects(generateBatch(channel, tag, count));
  await assert.rejects(generateBatch('KOL', campaign, 1), /私钥/);
  const { codes, manifest } = await generateBatch('TEST', campaign, 30);
  assert.equal(codes.length, 30);
  assert.equal(new Set(codes).size, 30);
  assert.equal(manifest.length, codes.length);
  for (let i = 0; i < codes.length; i++) {
    assert.deepEqual(manifest[i], { ...await digestCode(codes[i], digest), campaign });
    assert.match(manifest[i].digest, /^[a-f0-9]{64}$/);
  }
});

test('V1 历史格式 · 未接收款时无报价，合法但未发行的码不解锁，事务核销并发仅一次，重启复核摘要、渠道与批次', async t => {
  const db = await connect(t);
  const { codes, manifest } = await oldBatch('XHS', 2);
  const records = { issued: [manifest[0]] };
  const provider = createBillingProvider(db, digest, records);
  assert.equal(await provider.offer(), null);
  assert.equal(await provider.purchase('lifetime'), 'unavailable');
  assert.equal(await provider.restore(), 'unavailable');
  assert.equal(await provider.redeem('不存在'), 'invalid');
  assert.equal(await provider.redeem(codes[1]), 'invalid');
  assert.equal(await provider.hasLifetime(), false);
  const outcomes = await Promise.all([provider.redeem(codes[0]), provider.redeem(codes[0].toLowerCase())]);
  assert.deepEqual(outcomes.sort(), ['already_used', 'granted']);
  const rows = await db.getAllAsync('SELECT * FROM redemptions');
  assert.equal(rows.length, 1);
  const { redeemed_ms, ...record } = rows[0];
  assert.ok(redeemed_ms > 0);
  assert.deepEqual(record, { ...manifest[0], signature: null });
  assert.equal(await createBillingProvider(db, digest, records).restore(), 'granted');
  assert.equal(await createBillingProvider(db, digest, { issued: [] }).hasLifetime(), false);
  await db.runAsync("UPDATE redemptions SET channel='KOL'");
  assert.equal(await provider.hasLifetime(), false);
  await db.runAsync("UPDATE redemptions SET channel='XHS', campaign='冒充的批次'");
  assert.equal(await provider.hasLifetime(), false);
});

test('V1 历史格式 · 测试批次与正式名单隔离，发行版也不承认开发时留下的测试记录', async t => {
  const db = await connect(t);
  const { codes, manifest } = await generateBatch('TEST', campaign, 1);
  const production = createBillingProvider(db, digest, { issued: manifest });
  const development = createBillingProvider(db, digest, { issued: [], testing: manifest });
  assert.equal(await production.redeem(codes[0]), 'invalid');
  assert.equal(await development.redeem(codes[0]), 'granted');
  assert.equal(await production.hasLifetime(), false);
  assert.equal(await development.hasLifetime(), true);
});

test('V1 历史格式 · 事务失败回滚，不发放权益，解除故障后可重试', async t => {
  const db = await connect(t);
  const { codes, manifest } = await oldBatch('KOL', 1);
  const provider = createBillingProvider(db, digest, { issued: manifest });
  await db.execAsync("CREATE TRIGGER stop AFTER INSERT ON redemptions BEGIN SELECT RAISE(ABORT, 'busy'); END;");
  assert.equal(await provider.redeem(codes[0]), 'failed');
  assert.equal(await provider.hasLifetime(), false);
  await db.execAsync('DROP TRIGGER stop');
  assert.equal(await provider.redeem(codes[0]), 'granted');
});
