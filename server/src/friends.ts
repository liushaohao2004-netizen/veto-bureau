import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { employeeCode } from './identity.ts';
import { check, fields, RequestError, text, type Environment } from './input.ts';

export function friendRoutes(app: Hono<Environment>, db: DatabaseSync) {
  app.get('/v1/users/lookup', c => {
    const code = employeeCode(c.req.query('code'));
    const match = db.prepare('SELECT nickname,avatar FROM users WHERE code=?').get(code);
    if (!match) throw new RequestError(404, '查无此人，请核对工号');
    return c.json({ ...match, code: code.slice(0, 5) + '**' + code.slice(-2) });
  });

  app.post('/v1/friends/request', c => {
    const { code, message = '' } = fields(c, 'code', 'message');
    const recipient = db.prepare('SELECT user_id FROM users WHERE code=?').get(employeeCode(code))?.user_id;
    if (!recipient) throw new RequestError(404, '查无此人，请核对工号');
    check(c.var.userId !== recipient, '不能添加自己');
    const id = randomUUID();
    const result = db.prepare(`
      INSERT INTO friendships(id,sender,recipient,message) VALUES(?,?,?,?) ON CONFLICT DO NOTHING
    `).run(id, c.var.userId, recipient, text(message, 20));
    if (!result.changes) throw new RequestError(409, '已经是好友或已有待处理的申请');
    return c.json({ id });
  });

  app.get('/v1/friends', c => {
    const rows = db.prepare(`
      SELECT f.id,u.user_id,u.code,u.nickname,u.avatar,f.message,
        CASE WHEN f.sender=$me THEN f.sender_remark ELSE f.recipient_remark END AS remark,
        CASE WHEN f.accepted THEN 'friends' WHEN f.sender=$me THEN 'outgoing' ELSE 'incoming' END AS bucket
      FROM friendships f
      JOIN users u ON u.user_id=CASE WHEN f.sender=$me THEN f.recipient ELSE f.sender END
      WHERE f.sender=$me OR f.recipient=$me ORDER BY f.rowid DESC
    `).all({ me: c.var.userId });
    const result: Record<string, object[]> = { friends: [], incoming: [], outgoing: [] };
    for (const { bucket, ...friend } of rows) result[String(bucket)]!.push(friend);
    return c.json(result);
  });

  function changed(n: number | bigint) {
    if (!n) throw new RequestError(404, '好友关系或申请已不存在');
    return { ok: true };
  }
  app.post('/v1/friends/:id/accept', c => {
    fields(c);
    return c.json(changed(db.prepare(
      'UPDATE friendships SET accepted=1 WHERE id=? AND recipient=? AND accepted=0'
    ).run(c.req.param('id'), c.var.userId).changes));
  });
  app.post('/v1/friends/:id/reject', c => {
    fields(c);
    return c.json(changed(db.prepare(
      'DELETE FROM friendships WHERE id=? AND recipient=? AND accepted=0'
    ).run(c.req.param('id'), c.var.userId).changes));
  });
  app.delete('/v1/friends/:id', c => {
    return c.json(changed(db.prepare(
      'DELETE FROM friendships WHERE id=? AND ? IN (sender,recipient) AND accepted=1'
    ).run(c.req.param('id'), c.var.userId).changes));
  });
  app.patch('/v1/friends/:id', c => {
    const remark = text(fields(c, 'remark').remark, 20);
    const result = db.prepare(`
      UPDATE friendships SET
        sender_remark=CASE WHEN sender=$me THEN $remark ELSE sender_remark END,
        recipient_remark=CASE WHEN recipient=$me THEN $remark ELSE recipient_remark END
      WHERE id=$id AND $me IN (sender,recipient) AND accepted=1
    `).run({ me: c.var.userId, remark, id: c.req.param('id') });
    return c.json(changed(result.changes));
  });
}
