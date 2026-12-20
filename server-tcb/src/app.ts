import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { check, fields, integer, parseInput, RequestError, text, type Environment } from '../../server/src/input.ts';
import { signer } from '../../server-cf/src/signing.ts';
import { isSeal } from '../../src/db/types.ts';

type Row = Record<string, unknown>;
type Preview = Environment & { Variables: { tokenHash?: string } };
type Rpc = (action: string, args: Row) => Promise<Row>;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const randomPart = () => Array.from(randomBytes(6), n => '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[n & 31]).join('');
const randomCode = () => Array.from({ length: 4 }, randomPart).join('-');
function employeeCode(input: unknown) {
  check(typeof input === 'string' && /^DS-[2-9A-HJ-NP-Z]{6}$/i.test(input), '请输入完整工号');
  return input.toUpperCase();
}
const failures: Record<string, [RequestError['status'], string]> = {
  expired: [401, '登录已失效，请恢复账号'], recovery: [401, '恢复码无效或已更换'],
  unknown: [404, '查无此人，请核对工号'], self: [400, '不能添加自己'],
  duplicate: [409, '已经是好友或已有待处理的申请'], missingFriend: [404, '好友关系或申请已不存在'],
  changed: [409, '这张折子已送达，内容不能更改'], notFriends: [403, '请先添加对方为好友'],
  missingSlip: [404, '找不到折子'], forbidden: [403, '只有指定好友可以批阅'],
  closed: [409, '这张折子已经结案'], locked: [403, '这枚印章需要正式编制'],
};

function photo(value: unknown) {
  if (value == null) return null;
  const prefix = 'data:image/jpeg;base64,';
  check(typeof value === 'string' && value.startsWith(prefix), '请使用 JPEG 图片');
  const encoded = value.slice(prefix.length);
  const bytes = Buffer.from(encoded, 'base64');
  check(bytes.length >= 5 && bytes.length <= 180 * 1024 && bytes.toString('base64') === encoded
    && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217,
    '请使用不超过 180 KB 的 JPEG 图片');
  return value;
}

function present(row: Row) {
  const { comment, seal, angle_deg, decided_ms, ...slip } = row;
  return row.status === 'pending' ? slip : { ...slip, comment, seal, angle_deg, decided_ms };
}

export function createApp(rpc: Rpc, seed: string, legacy?: Rpc) {
  const key = signer(seed);
  const app = new Hono<Preview>();
  app.onError((error, c) => error instanceof RequestError
    ? c.json({ error: error.message }, error.status)
    : c.json({ error: '服务暂时不可用，请稍后重试' }, 500));
  app.notFound(c => c.json({ error: '没有此接口' }, 404));
  app.get('/health', parseInput, c => c.json({ ok: true }));
  app.use('/v1/*', bodyLimit({
    maxSize: 256 * 1024,
    onError: c => c.json({ error: '请求过大，请缩小配图' }, 413, { 'Cache-Control': 'no-store' }),
  }), parseInput);

  async function call(action: string, args: Row) {
    const result = await rpc(action, args);
    if (typeof result.error === 'string') {
      const failure = failures[result.error];
      if (!failure) throw new Error('未知响应');
      throw new RequestError(...failure);
    }
    return result;
  }

  async function start(old?: string) {
    const token = randomBytes(32).toString('base64url');
    const recovery_code = randomCode();
    const creds = { token_hash: hash(token), recovery_hash: hash(recovery_code) };
    const avatars = ['sage', 'clay', 'dusk', 'plum', 'straw', 'olive'];
    for (let i = 0; i < 8; i++) {
      const code = 'DS-' + randomPart();
      const data = old === undefined
        ? await call('register', { ...creds, code, user_id: randomUUID(), nickname: '审批员' + code.slice(-2),
          avatar: avatars[randomInt(avatars.length)] })
        : await call('recover', { ...creds, old_hash: hash(old.toUpperCase()) });
      if (!data.collision) return { ...data, token, recovery_code, public_key: key.public_key };
    }
    throw new Error('无法分配工号');
  }
  app.post('/v1/auth/bootstrap', async c => {
    fields(c);
    return c.json(await start());
  });
  app.post('/v1/auth/recover', async c =>
    c.json(await start(text(fields(c, 'recovery_code').recovery_code, 64, true))));

  // Authenticate inside the same RPC as the operation, without exposing the original bearer to PG.
  app.use('/v1/*', async (c, next) => {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(c.req.header('authorization') ?? '')?.[1];
    if (!token) throw new RequestError(...failures.expired!);
    c.set('tokenHash', hash(token));
    await next();
  });
  const run = (c: Context<Preview>, action: string, args: Row = {}) =>
    call(action, { ...args, token_hash: c.var.tokenHash });

  app.post('/v1/auth/rotate-recovery', async c => {
    fields(c);
    const recovery_code = randomCode();
    await run(c, 'rotate', { recovery_hash: hash(recovery_code) });
    return c.json({ recovery_code });
  });
  app.patch('/v1/users/me', async c =>
    c.json(await run(c, 'profile', { nickname: text(fields(c, 'nickname').nickname, 16, true) })));
  app.get('/v1/users/lookup', async c => {
    const code = employeeCode(c.req.query('code'));
    return c.json({ ...await run(c, 'lookup', { code }), code: code.slice(0, 5) + '**' + code.slice(-2) });
  });
  app.post('/v1/friends/request', async c => {
    const { code, message = '' } = fields(c, 'code', 'message');
    return c.json(await run(c, 'request', { id: randomUUID(), code: employeeCode(code), message: text(message, 20) }));
  });
  app.get('/v1/friends', async c => c.json(await run(c, 'friends')));
  for (const action of ['accept','reject']) {
    app.post('/v1/friends/:id/' + action, async c => {
      fields(c);
      return c.json(await run(c, action, { id: c.req.param('id') }));
    });
  }
  app.delete('/v1/friends/:id', async c => c.json(await run(c, 'remove', { id: c.req.param('id') })));
  app.patch('/v1/friends/:id', async c => c.json(await run(c, 'remark', {
    id: c.req.param('id'), remark: text(fields(c, 'remark').remark, 20),
  })));

  app.post('/v1/approvals', async c => {
    const input = fields(c, 'client_slip_id', 'friend_user_id', 'title', 'price_fen',
      'category', 'reason', 'photo_data_url', 'created_ms');
    const client_slip_id = text(input.client_slip_id, 128, true);
    const category = text(input.category, 12, true);
    check(/^[\w-]+$/.test(client_slip_id) && ['home','tech','food','wear','hobby','other'].includes(category));
    return c.json(present(await run(c, 'send', {
      client_slip_id, category, cloud_id: randomUUID(), now: Date.now(),
      friend_user_id: text(input.friend_user_id, 64, true), title: text(input.title, 60, true),
      price_fen: integer(input.price_fen, 1, 9999999999), reason: text(input.reason, 120),
      photo_data_url: photo(input.photo_data_url), created_ms: integer(input.created_ms),
    })));
  });
  app.post('/v1/approvals/:cloudId/decide', async c => {
    const { decision, comment, seal, angle_deg, decided_ms } =
      fields(c, 'decision', 'comment', 'seal', 'angle_deg', 'decided_ms');
    check(decision === 'approved' || decision === 'vetoed');
    check(isSeal(seal), '请选择有效印章');
    check(typeof angle_deg === 'number' && angle_deg >= -8 && angle_deg <= 6);
    return c.json(present(await run(c, 'decide', {
      decision, comment: text(comment, 120), seal, angle_deg, decided_ms: integer(decided_ms),
      now: Date.now(), cloud_id: c.req.param('cloudId'),
    })));
  });
  for (const action of ['inbox','sync']) {
    app.get('/v1/approvals/' + action, async c => {
      const raw = c.req.query('since') ?? '0';
      check(/^\d{1,16}$/.test(raw), '同步时间有误');
      const since = integer(Number(raw));
      const { approvals } = await run(c, action, { since });
      const rows = approvals as Row[];
      const page = rows.slice(0, 12);
      return c.json({ approvals: page.map(present), cursor: page.at(-1)?.updated_ms ?? since, more: rows.length > 12 });
    });
  }

  async function recordLegacy(c: Context<Preview>, user_id: string) {
    const record = await run(c, 'confirmed_legacy_grant', { user_id, now: Date.now() });
    if (record.user_id !== user_id || record.lifetime !== true) throw new Error('权益尚未确认');
  }
  app.get('/v1/entitlements', async c => {
    const row = await run(c, legacy ? 'mobile_status' : 'entitlements');
    const user_id = String(row.user_id);
    if (legacy && !row.lifetime && row.check_original) {
      // A failed legacy lookup must not interrupt normal Tencent login or approvals.
      const old = await legacy('status', { user_id }).catch(() => null);
      if (old?.lifetime === true) {
        await recordLegacy(c, user_id);
        return c.json(key.entitlement(user_id, true));
      }
    }
    return c.json(key.entitlement(user_id, row.lifetime === true));
  });
  app.post('/v1/redeem', async c => {
    const { code } = fields(c, 'code');
    check(typeof code === 'string' && code.length <= 192);
    let normalized = code.replace(/\s/g, '').replace(/[－—–]/g, '-').toUpperCase();
    const compact = /^(DS2T?)([23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{24})$/.exec(normalized);
    if (compact) normalized = compact[1] + '-' + compact[2]!.match(/.{6}/g)!.join('-');
    if (legacy && !/^DS2T?(?:-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}){4}$/.test(normalized)) {
      // Authenticate malformed submissions without scheduling a legacy lookup.
      await run(c, 'mobile_status');
      return c.json({ status: 'invalid' });
    }
    if (legacy && normalized.startsWith('DS2-')) {
      const { user_id } = await run(c, 'start_legacy_claim');
      if (typeof user_id !== 'string') throw new Error('原工号无效');
      const claim = await legacy('claim', { user_id, code_hash: hash(normalized) }).catch(() => null);
      if (claim?.status === 'invalid' || claim?.status === 'code_used_by_other') return c.json({ status: claim.status });
      if (claim?.status !== 'granted' && claim?.status !== 'already_owned') {
        return c.json({ error: '旧码核验暂未完成，请稍后用原码重试' }, 503);
      }
      await recordLegacy(c, user_id);
      return c.json({ status: claim.status, ...key.entitlement(user_id, true) });
    }
    const { status, user_id } = await run(c, 'redeem', { code_hash: hash(normalized), now: Date.now() });
    if (status === 'invalid' || status === 'code_used_by_other') return c.json({ status });
    if ((status !== 'granted' && status !== 'already_owned') || typeof user_id !== 'string') {
      throw new Error('核销异常');
    }
    return c.json({ status, ...key.entitlement(user_id, true) });
  });
  return app;
}
