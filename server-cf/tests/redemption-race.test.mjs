import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import app from '../src/index.ts';
import { D1Mock } from './d1.mjs';

const code = 'DS2-' + Array(4).fill('TEST22').join('-');

if (!isMainThread) {
  const DB = new D1Mock(workerData.file, { migrate: false });
  const env = { DB, ENTITLEMENT_SIGNING_SEED: workerData.seed };
  try {
    const registration = await app.request('/v1/auth/bootstrap', { method: 'POST' }, env);
    const { token, user_id } = await registration.json();
    parentPort.postMessage('ready');
    await once(parentPort, 'message');
    const response = await app.request('/v1/redeem', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    }, env);
    const { status } = await response.json();
    parentPort.postMessage({ status, user_id });
  } finally {
    DB.close();
  }
} else {
  test('两个 Worker 经独立 SQLite 连接同时核销，核销人和唯一的权益人一致', { timeout: 15000 }, async t => {
    const tmp = mkdtempDisposableSync(join(tmpdir(), 'bureau-d1-'));
    const file = join(tmp.path, 'race.sqlite');
    const DB = new D1Mock(file);
    const workers = [];
    t.after(async () => {
      await Promise.all(workers.map(worker => worker.terminate()));
      DB.close();
      tmp.remove();
    });
    await DB.prepare("INSERT INTO redemption_codes(code_hash,channel,campaign) VALUES(?,'GIFT','race')")
      .bind(createHash('sha256').update(code).digest('hex')).run();
    const workerData = { file, seed: randomBytes(32).toString('base64url') };
    for (let i = 0; i < 2; i++) workers.push(new Worker(new URL(import.meta.url), { workerData }));
    await Promise.all(workers.map(worker => once(worker, 'message')));
    const replies = workers.map(worker => once(worker, 'message').then(([reply]) => reply));
    workers.forEach(worker => worker.postMessage('go'));
    const results = await Promise.all(replies);
    assert.deepEqual(results.map(r => r.status).sort(), ['code_used_by_other', 'granted']);
    const winner = results.find(r => r.status === 'granted').user_id;
    assert.equal(await DB.prepare('SELECT redeemed_by_user_id FROM redemption_codes').first('redeemed_by_user_id'), winner);
    const rights = await DB.prepare('SELECT user_id FROM entitlements').all();
    assert.deepEqual(rights.results.map(r => r.user_id), [winner]);
  });
}
