// The Windows shortcut issues official single-use codes into Cloudflare D1 (--cf)
// while keeping the legacy local SQLite mode for USB dev tests.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const channels = new Map([
  ['', 'XHS'],
  ['1', 'XHS'],
  ['XHS', 'XHS'],
  ['2', 'KOL'],
  ['KOL', 'KOL'],
  ['3', 'GIFT'],
  ['GIFT', 'GIFT'],
]);
const campaignPattern = /^[\p{L}\p{N}._-]{1,64}$/u;

function parseMode(argv) {
  if (argv[0] !== '--interactive') return null;
  const flag = argv[1];
  if (flag === '--cf' || flag === '--cf-local') {
    if (argv.length > 3) return null;
    return {
      mode: flag === '--cf' ? 'cf-remote' : 'cf-local',
      customOut: argv[2],
    };
  }
  if (argv.length > 2) return null;
  return { mode: 'sqlite', customOut: flag };
}

async function promptLoop(nextLine, prompt, parse, retryMessage) {
  process.stdout.write(prompt);
  for (;;) {
    const step = await nextLine();
    if (step.done) return undefined;
    const parsed = parse(step.value.trim());
    if (parsed !== null) return parsed;
    process.stdout.write(retryMessage);
  }
}

async function runCloudflare(mode, customOut) {
  const remote = mode === 'cf-remote';
  const out = customOut || (remote ? join(import.meta.dirname, '../正式赠码') : join(homedir(), '剁手审批局-联调赠码'));
  const today = new Date().toISOString().slice(0, 10);
  process.stdout.write(
    (remote
      ? '目标数据库：Cloudflare 线上正式库（veto-bureau-db）'
      : '目标数据库：Cloudflare 本地测试库（veto-bureau-db --local）')
    + '\n明码保存目录（不显示在终端）：' + out + '\n\n',
  );

  const input = createInterface({ input: process.stdin, output: process.stdout });
  const iterator = input[Symbol.asyncIterator]();
  const nextLine = () => iterator.next();
  let channel;
  let campaign;
  let count;
  try {
    channel = await promptLoop(
      nextLine,
      '请选择渠道 [1=小红书 XHS / 2=达人 KOL / 3=赠送 GIFT]，回车默认 XHS：\n',
      value => channels.get(value.toUpperCase()) ?? null,
      '请输入 1、2、3 或 XHS、KOL、GIFT（回车默认 XHS）。\n',
    );
    if (channel === undefined) {
      process.stdout.write('已取消发码。\n');
      return;
    }

    campaign = await promptLoop(
      nextLine,
      `请输入活动名（1-64位字母/数字/汉字/._-，回车默认 ${today}）：\n`,
      value => {
        if (!value) return today;
        return campaignPattern.test(value) ? value : null;
      },
      '活动名仅支持 1-64 位字母、数字、汉字、点号、下划线或短横线，请重新输入。\n',
    );
    if (campaign === undefined) {
      process.stdout.write('已取消发码。\n');
      return;
    }

    count = await promptLoop(
      nextLine,
      '请输入签发数量（1 至 10000，回车取消）：\n',
      value => {
        if (!value) return '';
        return /^[1-9]\d{0,4}$/.test(value) && Number(value) <= 10000 ? value : null;
      },
      '请重新输入 1 至 10000 之间的整数，或直接回车取消。\n',
    );
    if (!count) {
      process.stdout.write('已取消发码。\n');
      return;
    }
  } finally {
    input.close();
  }

  if (!customOut) mkdirSync(out, { recursive: true, mode: 0o700 });
  process.stdout.write(
    remote ? '正在写入 Cloudflare 线上正式库，请稍候…\n' : '正在写入 Cloudflare 本地测试库，请稍候…\n',
  );
  const result = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, '../server-cf/scripts/issue-codes-d1.mjs'),
      '--channel', channel,
      '--campaign', campaign,
      '--count', count,
      '--out', out,
      remote ? '--remote' : '--local',
    ],
    {
      stdio: 'inherit',
      env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
    },
  );
  process.exitCode = result.status ?? 1;
  if (result.status === 0) {
    console.log('签发完成，请妥善保管赠码文件（切勿上传仓库或截图外泄）。目录为 ' + out);
  }
}

async function runLegacySqlite(customOut) {
  const out = customOut || join(homedir(), '剁手审批局-赠码');
  if (!process.env.DB_PATH) console.log('当前使用本机开发数据库，生成的码仅适用于本机服务。');
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const iterator = input[Symbol.asyncIterator]();
  let count;
  try {
    count = await promptLoop(
      () => iterator.next(),
      '将在当前服务数据库登记赠码。请输入数量（1 至 10000），回车取消。\n',
      value => {
        if (!value) return '';
        return /^[1-9]\d{0,4}$/.test(value) && Number(value) <= 10000 ? value : null;
      },
      '请重新输入 1 至 10000 之间的整数。\n',
    );
  } finally {
    input.close();
  }
  if (!count) return;
  if (!customOut) mkdirSync(out, { recursive: true, mode: 0o700 });
  const result = spawnSync(process.execPath, [
    join(import.meta.dirname, '../server/scripts/issue-codes.mjs'), '--out', out,
    '--channel', 'GIFT', '--campaign', new Date().toISOString().slice(0, 10), '--count', count,
  ], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
  if (result.status === 0) console.log('请妥善保管赠码文件。目录为 ' + out);
}

const parsed = parseMode(process.argv.slice(2));
if (!parsed) {
  console.error('用法：node scripts/gen-codes.mjs --interactive [--cf|--cf-local] [仓库外目录]');
  console.error('详见 server-cf/DEPLOY_CLOUDFLARE.md 或 SERVER_DEPLOY.md。');
  process.exitCode = 1;
} else if (parsed.mode === 'sqlite') {
  await runLegacySqlite(parsed.customOut);
} else {
  await runCloudflare(parsed.mode, parsed.customOut);
}
