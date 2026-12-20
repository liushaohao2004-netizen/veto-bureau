import { readFileSync } from 'node:fs';

function sql(file) {
  return readFileSync(new URL('../migrations/' + file + '.sql', import.meta.url), 'utf8');
}

// Share the schema and app procedures with preview, never its roles, users, proofs or codes.
export function mobileSchema() {
  const base = sql('0001_init') + '\n' + sql('0002_rpc');
  const declaration = "  WHEN 'entitlements' THEN";
  if (base.split(declaration).length !== 2) throw new Error('请核对权益接口');
  return base
    .replaceAll(/\bveto_bureau\b/g, 'veto_bureau_mobile')
    .replaceAll('veto_bureau_preview', 'veto_bureau_mobile')
    .replace('CREATE TABLE veto_bureau_mobile.users (', 'CREATE TABLE veto_bureau_mobile.users (\n  check_original boolean NOT NULL DEFAULT false,')
    .replace("DEFAULT (now() + interval '90 days')", "DEFAULT 'infinity'")
    .replace(declaration, sql('mobile-entitlements') + '\n' + declaration);
}

if (import.meta.main) process.stdout.write(mobileSchema());
