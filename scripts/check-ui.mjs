import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const project = resolve(import.meta.dirname, '..');
const tokens = 'src/theme/tokens.ts';
const releaseEndpoints = new Set([
  "export const sourceApi = 'https://veto-bureau-api.veto-bureau-server-cf.workers.dev';",
  "export const targetApi = 'https://painlog-admin-d3gti9bse71db106e-1409120590.ap-shanghai.app.tcloudbase.com/veto-bureau-mobile';",
]);
const checks = [
  ['纯黑或纯白', /#(?:(?:000|fff)[\da-f]?|(?:000000|ffffff)(?:[\da-f]{2})?)\b|["'](?:black|white)["']|\brgba?\(\s*(0|255)\s*,\s*\1\s*,\s*\1\b/i],
  ['原生绘图库', /\b(?:react-native-skia|skia)\b/i],
  ['表情图标', /[\p{Extended_Pictographic}\p{Regional_Indicator}]|\u20e3/u],
  ['系统提示框', /\b(?:Alert\s*\.\s*alert|alert)\s*\(/],
  ['外网资源', /(?:https?|wss?):\/\/|["']\/\/[a-z0-9-]+\.[a-z0-9-]+/i],
  ['渐变或毛玻璃', /\b(?:(?:Linear|Radial)Gradient|BlurView|expo-blur|expo-linear-gradient)\b|(?:linear|radial)-gradient\(/i],
  ['明文赠码', /\b(?:KOL|TEST|XHS)(?:-?[0-9A-Z]{6}){4}-?[0-9A-Z]{4}\b/i],
  ['明文赠码', /(?:KOL|XHS)-2-[a-zA-Z0-9_-]{118}/],
  ['明文赠码', /\bDS2T?(?:-?[A-Z0-9]{6}){4}\b/i],
];

const literalColor = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgba?|hsla?|hwb|lab|lch)\s*\(|\b(?:\w*color|fill|stroke)\s*[:=]\s*(?:\{\s*)?(?:["'](?!(?:none|currentColor)["'])[a-z]+["']|0x[\da-f]{6,8}\b)/i;

export function checkSource(path, source) {
  const issues = [];
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    const location = path + ' 第 ' + (index + 1) + ' 行';
    if (path !== tokens && literalColor.test(line)) issues.push(location + ' 含未引用主题的色值');
    for (const [reason, pattern] of checks) {
      if (reason === '外网资源' && path === 'src/cloud/release.ts' && releaseEndpoints.has(line.trim())) continue;
      if (reason === '外网资源' && path === 'src/cloud/context.tsx'
        && line.trim() === "const endpoint = process.env.EXPO_PUBLIC_API_URL ?? (__DEV__ ? 'http://127.0.0.1:8787' : '');") continue;
      if (pattern.test(line)) issues.push(location + ' 含' + reason);
    }
  }
  return issues;
}

if (import.meta.main) {
  const files = readdirSync(join(project, 'src'), { recursive: true })
    .filter(path => /\.(?:[cm]?[jt]sx?|json|css|svg)$/i.test(path))
    .map(path => 'src/' + path.split(sep).join('/'));
  files.push('app.config.ts', 'package.json');
  const issues = files.flatMap(file => checkSource(file, readFileSync(join(project, file), 'utf8')));
  if (issues.length) {
    for (const issue of issues) console.error(issue);
    process.exitCode = 1;
  } else {
    console.log('界面静态检查通过，共 ' + files.length + ' 份文件。');
  }
}
