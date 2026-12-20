import type { Hono } from 'hono';
import { employeeCode } from './identity.ts';
import { check, fields, RequestError, text, type Environment } from './input.ts';

export function friendRoutes(app: Hono<Environment>) {
  app.get('/v1/users/lookup', async c => {
    const code = employeeCode(c.req.query('code'));
    const match = await c.env.DB.prepare('SELECT nickname,avatar FROM users WHERE code=?').bind(code).first();
    if (!match) throw new RequestError(404, '查无此人，请核对工号');
    return c.json({ ...match, code: code.slice(0, 5) + '**' + code.slice(-2) });
  });

  app.post('/v1/friends/request', async c => {
    const { code, message = '' } = fields(c, 'code', 'message');
    const recipient = await c.env.DB.prepare('SELECT user_id FROM users WHERE code=?')
      .bind(employeeCode(code)).first<string>('user_id');
    if (!recipient) throw new RequestError(404, '查无此人，请核对工号');
    check(c.var.userId !== recipient, '不能添加自己');
    const id = crypto.randomUUID();
    const result = await c.env.DB.prepare(`
      INSERT INTO friendships(id,sender,recipient,message) VALUES(?,?,?,?) ON CONFLICT DO NOTHING
    `).bind(id, c.var.userId, recipient, text(message, 20)).run();
    if (!result.meta.changes) throw new RequestError(409, '已经是好友或已有待处理的申请');
    return c.json({ id });
  });

  app.get('/v1/friends', async c => {
    const { results } = await c.env.DB.prepare(`
      SELECT f.id,u.user_id,u.code,u.nickname,u.avatar,f.message,
        CASE WHEN f.sender=?1 THEN f.sender_remark ELSE f.recipient_remark END AS remark,
        CASE WHEN f.accepted THEN 'friends' WHEN f.sender=?1 THEN 'outgoing' ELSE 'incoming' END AS bucket
      FROM friendships f
      JOIN users u ON u.user_id=CASE WHEN f.sender=?1 THEN f.recipient ELSE f.sender END
      WHERE f.sender=?1 OR f.recipient=?1 ORDER BY f.rowid DESC
    `).bind(c.var.userId).all();
    const result: Record<string, object[]> = { friends: [], incoming: [], outgoing: [] };
    for (const { bucket, ...friend } of results) result[String(bucket)]!.push(friend);
    return c.json(result);
  });

  async function changed(statement: D1PreparedStatement) {
    const { meta } = await statement.run();
    if (!meta.changes) throw new RequestError(404, '好友关系或申请已不存在');
    return { ok: true };
  }
  app.post('/v1/friends/:id/accept', async c => {
    fields(c);
    return c.json(await changed(c.env.DB.prepare(
      'UPDATE friendships SET accepted=1 WHERE id=? AND recipient=? AND accepted=0'
    ).bind(c.req.param('id'), c.var.userId)));
  });
  app.post('/v1/friends/:id/reject', async c => {
    fields(c);
    return c.json(await changed(c.env.DB.prepare(
      'DELETE FROM friendships WHERE id=? AND recipient=? AND accepted=0'
    ).bind(c.req.param('id'), c.var.userId)));
  });
  app.delete('/v1/friends/:id', async c => {
    return c.json(await changed(c.env.DB.prepare(
      'DELETE FROM friendships WHERE id=? AND ? IN (sender,recipient) AND accepted=1'
    ).bind(c.req.param('id'), c.var.userId)));
  });
  app.patch('/v1/friends/:id', async c => {
    const remark = text(fields(c, 'remark').remark, 20);
    return c.json(await changed(c.env.DB.prepare(`
      UPDATE friendships SET
        sender_remark=CASE WHEN sender=?1 THEN ?2 ELSE sender_remark END,
        recipient_remark=CASE WHEN recipient=?1 THEN ?2 ELSE recipient_remark END
      WHERE id=?3 AND ?1 IN (sender,recipient) AND accepted=1
    `).bind(c.var.userId, remark, c.req.param('id'))));
  });
}
