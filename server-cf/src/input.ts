import type { Context, MiddlewareHandler } from 'hono';

type Fields = Record<string, unknown>;
export type Bindings = { DB: D1Database; ENTITLEMENT_SIGNING_SEED: string };
export type Environment = { Bindings: Bindings; Variables: { body: Fields; userId: string; tokenHash: string } };
export class RequestError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413;
  constructor(status: RequestError['status'], message: string) {
    super(message);
    this.status = status;
  }
}

export function check(value: unknown, message = '请求参数有误'): asserts value {
  if (!value) throw new RequestError(400, message);
}

// Only the two feeds and exact lookup accept any query parameters.
export const parseInput: MiddlewareHandler<Environment> = async (c, next) => {
  c.header('Cache-Control', 'no-store');
  const query = new URL(c.req.url).searchParams;
  const key = c.req.path === '/v1/users/lookup' ? 'code'
    : ['/v1/approvals/inbox', '/v1/approvals/sync'].includes(c.req.path) ? 'since' : null;
  check(Array.from(query.keys()).every(name => name === key && query.getAll(name).length === 1));

  let data: unknown = {};
  if (c.req.raw.body) {
    const raw = await c.req.text();
    if (raw) {
      check(/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') ?? ''));
      try { data = JSON.parse(raw); }
      catch { throw new RequestError(400, '请求格式有误'); }
    }
  }
  check(data && typeof data === 'object' && !Array.isArray(data));
  if (c.req.method === 'GET' || c.req.method === 'DELETE') check(!Object.keys(data).length);
  c.set('body', data as Fields);
  await next();
};

export function fields(c: Context<Environment>, ...allowed: string[]) {
  const data = c.var.body;
  check(Object.keys(data).every(k => allowed.includes(k)), '包含不支持的字段');
  return data;
}

export function text(value: unknown, max: number, required = false) {
  check(typeof value === 'string' && Array.from(value).length <= max
    && !/[\u0000-\u001F\u007F-\u009F\u2028-\u202E\u2066-\u2069\uD800-\uDFFF]/u.test(value));
  check(!required || value.trim().length > 0);
  return value.trim();
}

export function integer(value: unknown, min = 0, max = 253402271999999) {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max);
  return value;
}
