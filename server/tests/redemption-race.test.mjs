import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import { createApp } from '../src/app.ts';
import { issueCodes } from '../src/codes.ts';
import { openDatabase } from '../src/db.ts';

// Separate threads and database handles exercise SQLite's writer lock, even with synchronous statements.
if (!isMainThread) {
  const { file, code } = workerData;
  const db = openDatabase(file);
  const app = createApp(db, generateKeyPairSync('ed25519').privateKey);
  const user = await (await app.request('/v1/auth/bootstrap', { method: 'POST' })).json();
  parentPort.once('message', async () => {
    try {
      const response = await app.request('/v1/redeem', {
        method: 'POST', body: JSON.stringify({ code }),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + user.token },
      });
      const { status } = await response.json();
      parentPort.postMessage({ status, userId: user.user_id });
    } finally {
      db.close();
    }
  });
  parentPort.postMessage('ready');
} else {
  test('独立 SQLite 连接竞兑，核销记录和唯一一份权益属于同一工号', { timeout: 15000 }, async t => {
    const tmp = mkdtempDisposableSync(join(tmpdir(), 'bureau-race-'));
    const file = join(tmp.path, 'race.sqlite');
    const db = openDatabase(file);
    const workers = [];
    t.after(async () => {
      await Promise.all(workers.map(worker => worker.terminate()));
      db.close();
      tmp.remove();
    });
    const [code] = issueCodes(db, { channel: 'GIFT', campaign: 'race', count: 1 });
    let ready = 0;
    const results = await Promise.all([0, 1].map(() => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { file, code } });
      workers.push(worker);
      worker.once('error', reject);
      worker.on('message', message => {
        if (message !== 'ready') return resolve(message);
        if (++ready === 2) workers.forEach(w => w.postMessage('go'));
      });
    })));
    assert.deepEqual(results.map(r => r.status).sort(), ['code_used_by_other', 'granted']);
    const winner = results.find(r => r.status === 'granted').userId;
    assert.equal(db.prepare('SELECT redeemed_by_user_id FROM redemption_codes').get().redeemed_by_user_id, winner);
    assert.deepEqual(db.prepare('SELECT user_id FROM entitlements').all().map(r => r.user_id), [winner]);
  });
}
