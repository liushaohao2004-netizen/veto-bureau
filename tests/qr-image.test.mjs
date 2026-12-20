import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import jpeg from 'jpeg-js';
import { compressed, documentImage, readImage } from './qr-fixtures.mjs';
import { encodeMessage, encodeQrMessage, parseMessages, parseQrOrText, ProtocolError } from '../src/domain/protocol.ts';
import { createSlip, matchReply, prepareRequest, receiveRequest, replyText, requestText, stampSlip } from '../src/db/slips.ts';
import { connect } from './connect.mjs';
import { receiptCode } from '../src/domain/receiptCode.ts';
import { scanFailure } from '../src/domain/qrScan.ts';
import { dark, light } from '../src/theme/tokens.ts';

const request = {
  kind: 'request', requestId: 'ABEiM0RVZneImaq7', createdMs: 1797686400000,
  title: '华夫饼机', priceFen: 29900, category: 'home', reason: '打折等于赚钱',
};
const reply = {
  kind: 'reply', requestId: request.requestId, requestCrc: 'a6c9e7a1',
  decision: 'vetoed', comment: '先借一台试试。',
};
const longRequest = { ...request, title: '花'.repeat(60), reason: '那就周末做早餐吧'.repeat(15) };

test('印位使用整数像素，边框以内至少四格静区，在 240 个 ASCII 字节后切换纠错级别', () => {
  for (const length of [96, 240, 241, 812]) {
    const code = receiptCode('Q1:' + 'x'.repeat(length - 3));
    assert.equal(code.level, length <= 240 ? 'M' : 'L');
    assert.ok(code.quiet >= code.cell * 4 + 5);
    assert.ok(code.edge >= 256);
    assert.ok(Number.isInteger(code.cell) && code.cell >= 3);
    assert.match(code.path, /^(M\d+ \d+h\d+v\d+h-\d+Z)+$/);
  }
});

test('请示码与批复码仅缩短头部，保留旧版口令的字段白名单、原始字节和校验值', () => {
  for (const item of [request, reply, { ...reply, decision: 'approved', comment: '' }, longRequest]) {
    const legacy = encodeMessage(item);
    const compact = encodeQrMessage({ ...item, salary: 304500, hourlyFen: 5000, vault_id: 'private', image_path: 'file' });
    assert.equal(compact, (item.kind === 'request' ? 'Q1:' : 'R1:') + legacy.split(':')[1]);
    assert.match(compact, /^[QR]1:[a-zA-Z0-9_-]+\.[a-f0-9]{8}$/);
    const expected = parseMessages(legacy)[0];
    assert.deepEqual(parseQrOrText(compact), expected);
    assert.deepEqual(parseQrOrText('转给你 ' + legacy), expected);
  }
  assert.throws(() => encodeQrMessage({ ...longRequest, title: longRequest.title + '花' }), ProtocolError);
  assert.throws(() => encodeQrMessage({ ...longRequest, reason: longRequest.reason + '好' }), ProtocolError);
});

test('拒绝错误类型、版本、截断、尾部垃圾、篡改校验值与重新算过校验值的额外字段', () => {
  const q = encodeQrMessage(request);
  const extra = JSON.stringify([...JSON.parse(Buffer.from(q.slice(3, -9), 'base64url')), '额外字段']);
  const injected = 'Q1:' + Buffer.from(extra).toString('base64url') + '.' + crc32('Q1:' + extra).toString(16).padStart(8, '0');
  for (const bad of ['无关信息', 'Q1:', q.replace('Q1:', 'R1:'), q.replace('Q1:', 'Q2:'),
    q.slice(0, -1), q + '0', q.slice(0, -8) + '00000000', q.replace('Wy', 'xy'), injected]) {
    assert.throws(() => parseQrOrText(bad), ProtocolError);
  }
});

test('重新打开请示图复用原编号，手录留空默认微信好友批复，驳回仅记一次', async t => {
  const db = await connect(t);
  const row = await createSlip(db, { ...request, method: 'remote', price_fen: request.priceFen });
  const read = () => db.getFirstAsync('SELECT * FROM slips WHERE id=?', row.id);
  const original = await prepareRequest(db, row.id, Buffer.alloc(12));
  assert.equal(requestText(await read()), original);
  assert.equal(await prepareRequest(db, row.id, Buffer.alloc(12, 1)), original);
  assert.throws(() => requestText({ ...row, request_id: request.requestId, request_crc: '00000000' }));
  const stamp = { method: 'proxy', decision: 'vetoed', comment: '   ', angle: 0 };
  const done = await stampSlip(db, row.id, stamp);
  assert.equal(done.comment, '微信好友批复');
  assert.equal(done.method, 'proxy');
  assert.throws(() => requestText(done));
  await assert.rejects(stampSlip(db, row.id, stamp));
  assert.equal((await db.getFirstAsync('SELECT SUM(price_fen) AS total FROM savings')).total, request.priceFen);
});

for (const [name, theme] of [['浅色', light], ['深夜', dark]]) {
  test(name + '纸面 1080×1440 → JPEG 65 → 720×960，请示与批复均精确还原', async () => {
    for (const item of [request, reply, longRequest, { ...reply, decision: 'approved', comment: '好'.repeat(120) }]) {
      const thumbnail = compressed(documentImage(encodeQrMessage(item), theme));
      assert.equal(thumbnail.height, 960);
      const passes = [];
      const actual = await readImage(thumbnail, passes);
      assert.deepEqual(actual, parseMessages(encodeMessage(item))[0]);
      assert.equal(passes.length, 1);
    }
  });
}

test('竖版离线双机请示到批复，重复收图不重复建单，确认盖章后才入账', async t => {
  const sender = await connect(t);
  const friend = await connect(t);
  const own = await createSlip(sender, { ...request, method: 'remote', price_fen: request.priceFen }, request.createdMs);
  const text = await prepareRequest(sender, own.id, Buffer.alloc(12, 7));
  const scan = (legacy, theme) => readImage(compressed(documentImage(encodeQrMessage(parseQrOrText(legacy)), theme, 1920)));
  const incoming = await scan(text, dark);
  const guest = await receiveRequest(friend, incoming);
  assert.equal((await receiveRequest(friend, incoming)).id, guest.id);
  const stamp = { decision: 'vetoed', angle: -3, comment: '先借一台。' };
  const signed = await stampSlip(friend, guest.id, stamp);
  const receipt = await scan(replyText(signed), light);
  assert.equal((await matchReply(sender, receipt)).id, own.id);
  assert.equal((await sender.getAllAsync('SELECT * FROM savings')).length, 0);
  const done = await stampSlip(sender, own.id, { method: 'remote', decision: receipt.decision,
    request_id: receipt.requestId, request_crc: receipt.requestCrc, comment: receipt.comment, angle: 2 });
  assert.equal(done.comment, stamp.comment);
  assert.equal(done.status, stamp.decision);
  assert.equal((await sender.getFirstAsync('SELECT SUM(price_fen) AS total FROM savings')).total, request.priceFen);
  await assert.rejects(matchReply(sender, receipt), /结案/);
});

test('先压缩后缩图，再经 JPEG 65 二次转发仍能收折', async () => {
  const posted = compressed(documentImage(encodeQrMessage(longRequest), dark));
  const forwarded = jpeg.decode(jpeg.encode(posted, 65).data, { useTArray: true });
  assert.deepEqual(await readImage(forwarded), parseQrOrText(encodeMessage(longRequest)));
});

test('倒置带黑边的截图通过整图识别，普通图片与无关二维码只返回友好提示', async () => {
  const photo = compressed(documentImage(encodeQrMessage(reply), dark));
  const screenshot = { width: 720, height: 1080, data: new Uint8Array(720 * 1080 * 4) };
  new Uint32Array(screenshot.data.buffer).set(new Uint32Array(photo.data.buffer).reverse(), 720 * 60);
  const passes = [];
  assert.deepEqual(await readImage(screenshot, passes), parseQrOrText(encodeMessage(reply)));
  assert.equal(passes.length, 2);
  for (const payload of [null, 'ordinary-qr', encodeQrMessage(reply).slice(0, -1) + '0']) {
    await assert.rejects(readImage(documentImage(payload, light)), { message: scanFailure });
  }
});
