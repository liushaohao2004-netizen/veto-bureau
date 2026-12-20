import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Only public preview settings cross the Metro boundary. Override stale shell defaults.
const env = { ...process.env, EXPO_NO_DOTENV: '1' };
try {
  const config = parseEnv(readFileSync(new URL('../.env.preview', import.meta.url), 'utf8'));
  const { EXPO_PUBLIC_API_URL: url, EXPO_PUBLIC_ENTITLEMENT_KEY: key } = config;
  if (config.EXPO_PUBLIC_TCB_PREVIEW !== '1' || !/^https:\/\/[a-z0-9.-]+\/veto-bureau$/.test(url ?? '')
    || !/^[\w-]{43}$/.test(key ?? '')) throw new Error();
  env.EXPO_PUBLIC_TCB_PREVIEW = '1';
  env.EXPO_PUBLIC_API_URL = url;
  env.EXPO_PUBLIC_ENTITLEMENT_KEY = key;
} catch {
  console.error('请先核对 server-tcb/.env.preview 中的腾讯云测试地址和验签公钥。');
  process.exit(1);
}
for (const name of Object.keys(env)) if (name.startsWith('VB_')) delete env[name];
const cwd = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const command = args[0] === '--export-check'
  ? ['export', '--platform', 'android', '--output-dir', 'server-tcb/dist/android-preview']
  : ['start', '--go', '--port', '8093', ...args];
console.log('审批局 · 腾讯云测试。使用独立账本，请勿输入正式恢复码或兑换码。');
const child = spawnSync(process.execPath, ['node_modules/expo/bin/cli', ...command], { cwd, env, stdio: 'inherit' });
process.exitCode = child.status ?? 1;
