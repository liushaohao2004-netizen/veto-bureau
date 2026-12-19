import { strict as assert } from 'node:assert';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import { encodeMessage, parseMessages, requestIdFromBytes, ProtocolError } from '../src/domain/protocol.ts';

const request = {
  kind: 'request', requestId: 'ABEiM0RVZneImaq7', createdMs: 1797686400000,
  title: '华夫饼机', priceFen: 29900, category: 'home', reason: '打折等于赚钱',
};
const reply = {
  kind: 'reply', requestId: request.requestId, requestCrc: 'a6c9e7a1',
  decision: 'vetoed', comment: '先借一台试试。',
};
const q = '【剁手请示折】v1:WyJBQkVpTTBSVlpuZUltYXE3IiwxNzk3Njg2NDAwMDAwLCLljY7lpKvppbzmnLoiLDI5OTAwLCJob21lIiwi5omT5oqY562J5LqO6LWa6ZKxIl0.a6c9e7a1';
const r = '【剁手批复单】v1:WyJBQkVpTTBSVlpuZUltYXE3IiwiYTZjOWU3YTEiLCJWIiwi5YWI5YCf5LiA5Y-w6K-V6K-V44CCIl0.9548fafa';

test('规范 §4 两条联调向量逐字节往返，编码不携带其他字段', () => {
  assert.equal(requestIdFromBytes(Uint8Array.from({length:12}, (_, i) => i * 17)), request.requestId);
  assert.throws(() => requestIdFromBytes(new Uint8Array(11)));
  assert.equal(encodeMessage({...request, hourlyFen: 1500}), q);
  assert.equal(encodeMessage({...reply, priceFen: 99}), r);
  assert.deepEqual(parseMessages(q), [{...request, crc:'a6c9e7a1'}]);
  assert.deepEqual(parseMessages(r), [{...reply, crc:'9548fafa'}]);
});

test('容忍微信引文和折行，按顺序列出多条口令', () => {
  const noisy = '转发给你「' + [...q].join(' \n') + '」发件人：小鹿，回复如下：' + r + '，收到请确认';
  assert.deepEqual(parseMessages(noisy), [...parseMessages(q), ...parseMessages(r)]);
  const other = {...request,title:'𠮷野家 20% 折扣',reason:'\\"红包刚好够\\"'};
  assert.equal(parseMessages(encodeMessage(other))[0].title, other.title);
  assert.equal(parseMessages(encodeMessage({...reply,decision:'approved'}))[0].decision,'approved');
});

const errorCode = code => err => err instanceof ProtocolError && err.code === code;

test('区分未找到、残缺、过新、损坏和超限', () => {
  assert.throws(() => parseMessages('【费用报销】'), errorCode('missing'));
  assert.throws(() => parseMessages(q.slice(0,-1)), errorCode('truncated'));
  assert.throws(() => parseMessages(q.replace('v1:', 'v2:')), errorCode('version'));
  assert.throws(() => parseMessages(q.replace('v1:', 'v1:!')), ProtocolError);
  assert.throws(() => parseMessages(q.slice(0,-1)+'0'), errorCode('checksum'));
  assert.throws(() => parseMessages(q.replace('请示折','批复单')), errorCode('checksum'));
  assert.throws(() => parseMessages('中'.repeat(2731)+q), errorCode('size'));
  assert.throws(() => parseMessages('【剁手请示折】v1:'+'A'.repeat(1367)+'.00000000'), errorCode('size'));
});

// Construct independently checksummed invalid inputs using Node's standard libraries.
function wrap(raw, isReply=false) {
  const body = Buffer.from(raw);
  const checksum = crc32(Buffer.concat([Buffer.from(isReply ? 'R1:' : 'Q1:'),body]));
  return (isReply ? '【剁手批复单】' : '【剁手请示折】')+'v1:'+body.toString('base64url')+'.'+checksum.toString(16).padStart(8,'0');
}

test('校验和正确也要拒绝不合法的 UTF-8、JSON 与数组内容', () => {
  for (const raw of [
    Buffer.from([0xc0,0x80]), '{"x":1}', '[', '[null]', '["foo"]',
    JSON.stringify([request.requestId, 1, '茶', 10, 'food', '好喝', '注入字段']),
    JSON.stringify([request.requestId, 1, '茶', 10, 'toString', '好喝']),
  ]) assert.throws(() => parseMessages(wrap(raw)),errorCode('invalid'));
  const fields = [request.requestId, request.createdMs, '茶', 10, 'food', ''];
  for (const [i,bad] of [
    [0,'短号'],[1,-1],[1,1e20],[2,'   '],[2,'茶'.repeat(61)],[2,'\ud800'],
    [3,'1000'],[3,0],[3,1.2],[3,1e10],[4,'travel'],[5,'很\n想要'],[5,'\u001f'],[5,'啊'.repeat(121)],
  ]) {
    const payload = [...fields];
    payload[i] = bad;
    assert.throws(() => parseMessages(wrap(JSON.stringify(payload))),errorCode('invalid'));
  }
  for (const bad of [
    [request.requestId,'a6c9e7a1','X','否'],
    [request.requestId,'invalid','A','好'],
    [request.requestId,'a6c9e7a1','V',null],
    [request.requestId,'a6c9e7a1','V','好',999],
  ]) assert.throws(() => parseMessages(wrap(JSON.stringify(bad),true)),errorCode('invalid'));
  assert.throws(() => encodeMessage({...request,title:'\r'}),errorCode('invalid'));
  assert.throws(() => encodeMessage({...reply,decision:'other'}),errorCode('invalid'));
});

test('拒绝非规范 Base64URL 填充或尾部别名，避免同一串字节拥有多个表示', () => {
  assert.throws(() => parseMessages(q.replace('.a6', '=.a6')),ProtocolError);
  assert.throws(() => parseMessages(q.replace('Il0.', 'Il1.')),ProtocolError);
});
