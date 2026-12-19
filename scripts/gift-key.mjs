import { spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const project = realpathSync(resolve(import.meta.dirname, '..'));
const issuer = join(project, 'src', 'billing', 'issuer.json');
const folder = join(homedir(), '.veto-bureau-keys');
const keyFile = join(folder, 'gift-issuer-v2.dpapi');

// Only binary anonymous pipes carry private material. No shell interpolation,
// temporary plaintext files, password arguments, or environment variables.
function dpapi(input, protect) {
  if (process.platform !== 'win32') throw new Error('请在签发用的 Windows 账户下运行。');
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $buffer = New-Object System.IO.MemoryStream
    [Console]::OpenStandardInput().CopyTo($buffer)
    $data = [System.Security.Cryptography.ProtectedData]::${protect ? 'Protect' : 'Unprotect'}(
      $buffer.ToArray(), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::OpenStandardOutput().Write($data, 0, $data.Length)
  `;
  const exe = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', script],
    { input, windowsHide: true, timeout: 15000 });
  if (result.status !== 0 || !result.stdout.length) throw new Error('Windows 密钥保护失败，请使用原签发电脑和账户。');
  return result.stdout;
}

function readKey() {
  if (!existsSync(keyFile)) throw new Error('未找到赠码私钥，请使用原签发电脑和账户。');
  const der = dpapi(readFileSync(keyFile), false);
  try {
    return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  } finally {
    der.fill(0);
  }
}

function publicPart(key) {
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('赠码密钥类型不符。');
  return createPublicKey(key).export({ format: 'jwk' }).x;
}

export function loadIssuer() {
  const key = readKey();
  if (publicPart(key) !== JSON.parse(readFileSync(issuer, 'utf8')).publicKey) {
    throw new Error('赠码密钥与应用验签公钥不一致，已停止发码。');
  }
  return key;
}

function initialize() {
  if (existsSync(issuer)) throw new Error('项目已有验签公钥，不会覆盖。请使用 check 核对。');
  if (process.platform !== 'win32') throw new Error('请在 Windows 上初始化赠码密钥。');
  if (!existsSync(folder)) mkdirSync(folder, { mode: 0o700 });
  const rel = relative(project, realpathSync(folder));
  if (lstatSync(folder).isSymbolicLink() || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) {
    throw new Error('请使用项目外的独立密钥目录。');
  }
  // Recover the public part after an interrupted initialization. Never replace an existing key.
  if (!existsSync(keyFile)) {
    const { privateKey } = generateKeyPairSync('ed25519');
    const der = privateKey.export({ type: 'pkcs8', format: 'der' });
    try {
      writeFileSync(keyFile, dpapi(der, true), { flag: 'wx', mode: 0o600 });
    } finally {
      der.fill(0);
    }
  }
  const publicKey = publicPart(readKey());
  writeFileSync(issuer, JSON.stringify({ publicKey }, null, 2) + '\n', { flag: 'wx' });
}

if (import.meta.main) {
  try {
    if (process.argv[2] === 'init') initialize();
    else if (process.argv[2] !== 'check') throw new Error('用法：node scripts/gift-key.mjs init 或 check');
    loadIssuer();
    console.log('赠码私钥可由本机当前账户解密，与应用公钥匹配。');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
