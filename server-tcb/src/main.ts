import { serve } from '@hono/node-server';
import { createApp } from './app.ts';

const mobile = process.env.VB_DEPLOYMENT === 'mobile';
const { VB_PUBLISH_KEY, VB_RPC_PROOF, VB_SIGNING_SEED, VB_ENV_ID, VB_BRIDGE_SECRET } = process.env;
if (!VB_PUBLISH_KEY || !VB_SIGNING_SEED || !VB_RPC_PROOF || !VB_ENV_ID || !/^[a-z0-9-]+$/.test(VB_ENV_ID)) {
  throw new Error('缺少审批局环境配置');
}
if (mobile && !/^[\w-]{43}$/.test(VB_BRIDGE_SECRET ?? '')) throw new Error('缺少旧码核验配置');
const endpoint = 'https://' + VB_ENV_ID + '.api.tcloudbasegateway.com/v1/rdb/rest/rpc/' +
  (mobile ? 'veto_bureau_mobile' : 'veto_bureau_preview');
async function original(action: string, args: Record<string, unknown>) {
  if (action !== 'claim' && action !== 'status') throw new Error('不支持的旧码操作');
  const { user_id, code_hash } = args;
  const response = await fetch('https://veto-bureau-redemptions.veto-bureau-server-cf.workers.dev/' + action, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(action === 'status' ? 2200 : 4500),
    headers: { Authorization: 'Bearer ' + VB_BRIDGE_SECRET, 'Content-Type': 'application/json' },
    body: JSON.stringify(action === 'claim' ? { user_id, code_hash } : { user_id }),
  });
  if (!response.ok) throw new Error('旧码核验暂不可用');
  return await response.json() as Record<string, unknown>;
}
const app = createApp(async (action, args) => {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + VB_PUBLISH_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, args, proof: VB_RPC_PROOF }),
    signal: AbortSignal.timeout(6000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('数据库暂不可用');
  const result = await response.json();
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('数据库响应异常');
  return result as Record<string, unknown>;
}, VB_SIGNING_SEED, mobile ? original : undefined);
serve({ fetch: app.fetch, hostname: '0.0.0.0', port: 9000 });
