import type { Hono } from 'hono';
import { check, fields, integer, RequestError, text, type Environment } from './input.ts';

const seals = [
  'standard', 'round', 'steel', 'post', 'jade', 'plum', 'gourd', 'fan', 'cloud', 'void',
  'audit', 'receipt', 'clock', 'vault', 'cat', 'dog', 'ticket', 'lantern', 'coffee', 'ribbon',
];
const categories = ['home', 'tech', 'food', 'wear', 'hobby', 'other'];
const pageSize = 12;
type Row = Record<string, string | number | null>;

// Compute inside each write so concurrent writes and clock rollbacks cannot reuse a cursor.
const nextTimestamp = '(SELECT max(?, coalesce(max(updated_ms),0)+1) FROM approvals)';

function select(withPhoto = false) {
  return `
    SELECT a.cloud_id,a.sender_id,u.nickname AS sender_name,a.client_slip_id,a.friend_user_id,
      a.title,a.price_fen,a.category,a.reason,${withPhoto ? 'a.photo_data_url' : 'NULL AS photo_data_url'},
      a.created_ms,a.updated_ms,a.status,a.comment,a.seal,a.angle_deg,a.decided_ms
    FROM approvals a JOIN users u ON u.user_id=a.sender_id`;
}

function photo(value: unknown) {
  if (value == null) return null;
  const prefix = 'data:image/jpeg;base64,';
  check(typeof value === 'string' && value.startsWith(prefix), '请使用 JPEG 图片');
  const encoded = value.slice(prefix.length);
  const message = '请使用不超过 180 KB 的 JPEG 图片';
  let bytes: string;
  try { bytes = atob(encoded); }
  catch { throw new RequestError(400, message); }
  check(bytes.length <= 180 * 1024 && btoa(bytes) === encoded
    && bytes.startsWith('\xff\xd8\xff') && bytes.endsWith('\xff\xd9'), message);
  return value;
}

function present({ comment, seal, angle_deg, decided_ms, ...slip }: Row) {
  if (slip.status === 'pending') return slip;
  return { ...slip, comment, seal, angle_deg, decided_ms };
}

export function approvalRoutes(app: Hono<Environment>) {
  app.post('/v1/approvals', async c => {
    const db = c.env.DB;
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
    // Only new deliveries require a current friendship. Read the canonical row even after unlinking.
    const friend = draft.friend_user_id;
    const [, result] = await db.batch<Row>([
      db.prepare(`
        INSERT INTO approvals(cloud_id,sender_id,client_slip_id,friend_user_id,title,price_fen,
          category,reason,photo_data_url,created_ms,updated_ms)
        SELECT ?,?,?,?,?,?,?,?,?,?,${nextTimestamp}
        WHERE EXISTS (
          SELECT 1 FROM friendships WHERE accepted=1 AND
            ((sender=? AND recipient=?) OR (sender=? AND recipient=?))
        )
        ON CONFLICT(sender_id,client_slip_id) DO NOTHING
      `).bind(crypto.randomUUID(), sender, draft.client_slip_id, friend, draft.title, draft.price_fen,
        draft.category, draft.reason, draft.photo_data_url, draft.created_ms, Date.now(),
        sender, friend, friend, sender),
      db.prepare(select(true) + ' WHERE a.sender_id=? AND a.client_slip_id=?').bind(sender, draft.client_slip_id),
    ]);
    const slip = result!.results[0];
    if (!slip) throw new RequestError(403, '请先添加对方为好友');
    if (Object.entries(draft).some(([key, value]) => slip[key] !== value)) {
      throw new RequestError(409, '这张折子已送达，内容不能更改');
    }
    return c.json(present({ ...slip, photo_data_url: null }));
  });

  app.post('/v1/approvals/:cloudId/decide', async c => {
    const db = c.env.DB;
    const id = c.req.param('cloudId');
    const user = c.var.userId;
    const input = fields(c, 'decision', 'comment', 'seal', 'angle_deg', 'decided_ms');
    const { decision, seal, angle_deg } = input;
    check(decision === 'approved' || decision === 'vetoed');
    check(typeof seal === 'string' && seals.includes(seal), '请选择有效印章');
    check(typeof angle_deg === 'number' && angle_deg >= -8 && angle_deg <= 6);
    const comment = text(input.comment, 120);
    const decided = integer(input.decided_ms);
    const [update, result] = await db.batch<Row>([
      db.prepare(`
        UPDATE approvals SET status=?,comment=?,seal=?,angle_deg=?,decided_ms=?,updated_ms=${nextTimestamp}
        WHERE cloud_id=? AND friend_user_id=? AND status='pending'
          AND (? IN ('standard','round') OR EXISTS (
            SELECT 1 FROM entitlements WHERE user_id=? AND lifetime=1
          ))
      `).bind(decision, comment, seal, angle_deg, decided, Date.now(), id, user, seal, user),
      db.prepare(select() + ' WHERE a.cloud_id=?').bind(id),
    ]);
    const slip = result!.results[0];
    if (!slip) throw new RequestError(404, '找不到折子');
    if (slip.friend_user_id !== user) throw new RequestError(403, '只有指定好友可以批阅');
    if (update!.meta.changes !== 1) {
      if (slip.status !== 'pending') throw new RequestError(409, '这张折子已经结案');
      throw new RequestError(403, '这枚印章需要正式编制');
    }
    return c.json(present(slip));
  });

  for (const endpoint of ['inbox', 'sync']) {
    const owner = endpoint === 'inbox' ? 'friend_user_id' : 'sender_id';
    app.get('/v1/approvals/' + endpoint, async c => {
      const raw = c.req.query('since') ?? '0';
      check(/^\d{1,16}$/.test(raw), '同步时间有误');
      const since = integer(Number(raw));
      const { results: rows } = await c.env.DB.prepare(select(endpoint === 'inbox')
        + ' WHERE a.' + owner + '=? AND a.updated_ms>? ORDER BY a.updated_ms LIMIT ?')
        .bind(c.var.userId, since, pageSize + 1).all<Row>();
      const more = rows.length > pageSize;
      if (more) rows.pop();
      return c.json({
        approvals: rows.map(present),
        cursor: rows.at(-1)?.updated_ms ?? since,
        more,
      });
    });
  }
}
