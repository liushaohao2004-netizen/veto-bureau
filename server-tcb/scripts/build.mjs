import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const mobile = process.argv.includes('--mobile');
const output = mobile ? 'dist/mobile-deploy/functions/veto-bureau-mobile' : 'dist/veto-bureau-preview';
const dir = new URL('../' + output + '/', import.meta.url);
await mkdir(dir, { recursive: true });
await build({
  absWorkingDir: root, platform: 'node', target: 'node20.19', format: 'cjs',
  entryPoints: ['src/main.ts'], outfile: output + '/index.js',
  define: { 'process.env.VB_DEPLOYMENT': JSON.stringify(mobile ? 'mobile' : 'preview') },
  bundle: true, minify: true, legalComments: 'inline',
});
const result = await readFile(new URL('index.js', dir), 'utf8');
if (result.includes('node:sqlite')) throw new Error('云函数不能依赖本机 SQLite');
await writeFile(new URL('scf_bootstrap', dir), '#!/bin/bash\nexec node index.js\n', { mode: 0o755 });
await writeFile(new URL('../package.json', dir), '{"type":"commonjs"}\n');
if (mobile) {
  const config = JSON.parse(await readFile(new URL('../cloudbaserc.json', import.meta.url), 'utf8'));
  config.functionRoot = 'functions';
  const fn = config.functions[0];
  fn.name = 'veto-bureau-mobile';
  fn.envVariables.VB_BRIDGE_SECRET = '{{env.VB_BRIDGE_SECRET}}';
  await writeFile(new URL('../../cloudbaserc.json', dir), JSON.stringify(config, null, 2));
}
