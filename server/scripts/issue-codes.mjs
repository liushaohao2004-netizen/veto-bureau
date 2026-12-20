import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { databasePath, openDatabase } from '../src/db.ts';
import { issueCodes } from '../src/codes.ts';

function outsideProject(path) {
  if (!path || !isAbsolute(path)) throw new Error();
  const output = realpathSync(path);
  const server = realpathSync(join(import.meta.dirname, '..'));
  const parent = dirname(server);
  const project = existsSync(join(parent, 'app.config.ts')) ? parent : server;
  const rel = relative(project, output);
  if (!statSync(output).isDirectory() || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) {
    throw new Error();
  }
  return output;
}

function run() {
  const { values } = parseArgs({ options: {
    channel: { type: 'string' }, campaign: { type: 'string' },
    count: { type: 'string' }, out: { type: 'string' },
  } });
  if (databasePath === ':memory:' || !/^[1-9]\d{0,4}$/.test(values.count ?? '')) throw new Error();
  const directory = outsideProject(values.out);
  const count = Number(values.count);
  const { channel, campaign } = values;
  process.umask(0o077);
  const db = openDatabase();
  try {
    const name = '赠码-' + channel + '-' + Date.now() + '-' + randomUUID() + '.txt';
    issueCodes(db, { channel, campaign, count }, codes => {
      writeFileSync(join(directory, name), codes.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
    });
    console.log('已签发 ' + count + ' 枚，文件名为 ' + name);
  } finally {
    db.close();
  }
}

try { run(); }
catch {
  console.error('发码未完成。请核对数据库、参数与仓库外的可写目录。若生成了不完整批次，请勿分发。');
  console.error('用法 npm run gift -- --channel XHS --campaign spring --count 20 --out <已有目录的绝对路径>');
  process.exitCode = 1;
}
