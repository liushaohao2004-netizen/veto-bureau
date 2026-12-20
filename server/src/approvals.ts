import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { Hono } from 'hono';
import { hasLifetime } from './codes.ts';
import { transaction } from './db.ts';
import { check, fields, integer, RequestError, text, type Environment } from './input.ts';

const seals = [
  'standard', 'round', 'steel', 'post', 'jade', 'plum', 'gourd', 'fan', 'cloud', 'void',
  'audit', 'receipt', 'clock', 'vault', 'cat', 'dog', 'ticket', 'lantern', 'coffee', 'ribbon',
];
const categories = ['home', 'tech', 'food', 'wear', 'hobby', 'other'];
const pageSize = 12;
const select = `
  SELECT a.cloud_id,a.sender_id,u.nickname AS sender_name,a.client_slip_id,a.friend_user_id,
    a.title,a.price_fen,a.category,a.reason,a.photo_data_url,a.created_ms,a.updated_ms,
    a.status,a.comment,a.seal,a.angle_deg,a.decided_ms
  FROM approvals a JOIN users u ON u.user_id=a.sender_id`;

function photo(value: unknown) {
  if (value == null) return null;
  const prefix = 'data:image/jpeg;base64,';
  check(typeof value === 'string' && value.startsWith(prefix), '请使用 JPEG 图片');
  const encoded = value.slice(prefix.length);
  const bytes = Buffer.from(encoded, 'base64');
  check(bytes.length <= 180 * 1024 && encoded === bytes.toString('base64')
    && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    && bytes.at(-2) === 255 && bytes.at(-1) === 217, '请使用不超过 180 KB 的 JPEG 图片');
  return value;
}

function present({ comment, seal, angle_deg, decided_ms, ...slip }: Record<string, SQLOutputValue>,
  inbox = false) {
  // The sender already has the original. Only the recipient's inbox needs the image.
  if (!inbox) slip.photo_data_url = null;
  if (slip.status === 'pending') return slip;
  return { ...slip, comment, seal, angle_deg, decided_ms };
}

// Called under the writer lock. Millisecond collisions and clock rollbacks must not skip a decision.
function nextTimestamp(db: DatabaseSync) {
  return db.prepare('SELECT max(?,coalesce(max(updated_ms),0)+1) AS ms FROM approvals')
    .get(Date.now())!.ms as number;
}

export function approvalRoutes(app: Hono<Environment>, db: DatabaseSync) {
  function read(cloudId: string) {
    return present(db.prepare(select + ' WHERE a.cloud_id=?').get(cloudId)!);
  }

  app.post('/v1/approvals', c => {
    const sender = c.var.userId;
    const input = fields(c, 'client_slip_id', 'friend_user_id', 'title', 'price_fen',
      'category', 'reason', 'photo_data_url', 'created_ms');
    const draft = {
      client_slip_id: text(input.client_slip_id, 128, true),
      friend_user_id: text(input.friend_user_id, 64, true),
      title: text(input.title, 60, true),
      price_fen: integer(input.price_fen, 1, 9999999999),
      category: text(input.category, 12, true),
      reason: text(input.reason, 120),
      photo_data_url: photo(input.photo_data_url),
      created_ms: integer(input.created_ms),
    };
    check(/^[\w-]+$/.test(draft.client_slip_id) && categories.includes(draft.category));
    const result = transaction(db, () => {
      // Retries after lost responses must still succeed if the friendship has since ended.
      const existing = db.prepare(select + ' WHERE a.sender_id=? AND a.client_slip_id=?')
        .get(sender, draft.client_slip_id);
      if (existing) {
        if (Object.entries(draft).some(([key, value]) => existing[key] !== value)) {
          throw new RequestError(409, '这张折子已送达，内容不能更改');
        }
        return present(existing);
      }
      const friend = db.prepare(`
        SELECT 1 FROM friendships WHERE accepted=1 AND
          ((sender=$sender AND recipient=$friend) OR (sender=$friend AND recipient=$sender))
      `).get({ sender, friend: draft.friend_user_id });
      if (!friend) throw new RequestError(403, '请先添加对方为好友');
      const id = randomUUID();
      db.prepare(`
        INSERT INTO approvals(cloud_id,sender_id,client_slip_id,friend_user_id,title,price_fen,
          category,reason,photo_data_url,created_ms,updated_ms)
        VALUES($id,$sender,$client_slip_id,$friend_user_id,$title,$price_fen,
          $category,$reason,$photo_data_url,$created_ms,$updated_ms)
      `).run({ ...draft, id, sender, updated_ms: nextTimestamp(db) });
      return read(id);
    });
    return c.json(result);
  });

  app.post('/v1/approvals/:cloudId/decide', c => {
    const id = c.req.param('cloudId');
    const user = c.var.userId;
    const input = fields(c, 'decision', 'comment', 'seal', 'angle_deg', 'decided_ms');
    const { decision, seal, angle_deg } = input;
    check(decision === 'approved' || decision === 'vetoed');
    check(typeof seal === 'string' && seals.includes(seal), '请选择有效印章');
    check(typeof angle_deg === 'number' && angle_deg >= -8 && angle_deg <= 6);
    const comment = text(input.comment, 120);
    const decided = integer(input.decided_ms);
    const result = transaction(db, () => {
      const slip = db.prepare('SELECT friend_user_id,status FROM approvals WHERE cloud_id=?').get(id);
      if (!slip) throw new RequestError(404, '找不到折子');
      if (slip.friend_user_id !== user) throw new RequestError(403, '只有指定好友可以批阅');
      if (slip.status !== 'pending') throw new RequestError(409, '这张折子已经结案');
      if (seal !== 'standard' && seal !== 'round' && !hasLifetime(db, user)) {
        throw new RequestError(403, '这枚印章需要正式编制');
      }
      const update = db.prepare(`
        UPDATE approvals SET status=?,comment=?,seal=?,angle_deg=?,decided_ms=?,updated_ms=?
        WHERE cloud_id=? AND friend_user_id=? AND status='pending'
      `).run(decision, comment, seal, angle_deg, decided, nextTimestamp(db), id, user);
      if (update.changes !== 1) throw new RequestError(409, '这张折子已经结案');
      return read(id);
    });
    return c.json(result);
  });

  for (const endpoint of ['inbox', 'sync']) {
    const owner = endpoint === 'inbox' ? 'friend_user_id' : 'sender_id';
    app.get('/v1/approvals/' + endpoint, c => {
      const raw = c.req.query('since') ?? '0';
      check(/^\d{1,16}$/.test(raw), '同步时间有误');
      const since = integer(Number(raw));
      const rows = db.prepare(select + ' WHERE a.' + owner + '=? AND a.updated_ms>? ORDER BY a.updated_ms LIMIT ?')
        .all(c.var.userId, since, pageSize + 1);
      const more = rows.length > pageSize;
      if (more) rows.pop();
      return c.json({
        approvals: rows.map(row => present(row, endpoint === 'inbox')),
        cursor: rows.at(-1)?.updated_ms ?? since,
        more,
      });
    });
  }
}
