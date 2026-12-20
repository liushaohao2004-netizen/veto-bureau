import type { SQLiteDatabase } from 'expo-sqlite';
import { beijingYear, hourlyFen, MAX_FEN } from '../domain/conversion.ts';
import { cleanText, isCategory } from '../domain/protocol.ts';
import { writeTransaction } from './transaction.ts';
import { defaultSeal, isSeal, type CustomComment, type Settings, type Slip, type Vault } from './types.ts';

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

type Rows = {
  settings: Settings;
  vaults: Vault;
  slips: Omit<Slip,
    'due_ms' | 'request_id' | 'request_crc' | 'image_path' | 'cloud_user_id' | 'cloud_id' |
    'guest_client_id' | 'friend_id' | 'friend_name' | 'photo_data_url' | 'read_ms' | 'sync_state'>;
  custom_comments: CustomComment;
};

type Check = (value: unknown) => boolean;
const oneOf = (...options: readonly unknown[]): Check => v => options.includes(v);
const nullable = (check: Check): Check => v => v === null || check(v);
const integer = (min: number, max: number): Check =>
  v => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const text = (limit: number, optional = false): Check =>
  v => typeof v === 'string' && v.length <= limit * 2 &&
    cleanText(v, limit) && (optional || !!v.trim());
const id: Check = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const money = integer(1, MAX_FEN);
const hourly = integer(1, MAX_FEN * 60);
const time = integer(0, Date.UTC(10000, 0, 1) - 8 * 3600000 - 1);
const officer = oneOf('accountant', 'friend', 'future', 'sage');

// The same fixed allowlist drives export, validation and bound INSERTs.
// New schema columns never become portable by accident.
const schema = {
  settings: {
    id: oneOf(1), salary_mode: oneOf('hourly', 'monthly'), hourly_fen: hourly,
    monthly_fen: nullable(money), month_minutes: integer(1, 44640), tea_fen: money, officer,
    theme: oneOf('light', 'dark'), muted: oneOf(0, 1), intro_step: integer(1, 4),
    active_vault_id: nullable(id), seal: isSeal,
  },
  vaults: {
    id, name: text(40), target_fen: money, created_ms: time, archived_ms: nullable(time),
  },
  slips: {
    id, origin: oneOf('own'), title: text(60), price_fen: money, category: isCategory,
    reason: text(120, true), created_ms: time, vault_id: id, hourly_fen: hourly,
    tea_fen: money, target_fen: money, method: oneOf('local', 'face', 'remote', 'proxy'),
    officer: nullable(officer), status: oneOf('pending', 'cooling', 'vetoed', 'approved'),
    cooled_ms: nullable(time), decided_ms: nullable(time), case_year: nullable(integer(1970, 9999)),
    case_no: nullable(integer(1, 2147483647)), comment: nullable(text(120, true)),
    angle_deg: nullable(v => typeof v === 'number' && v >= -8 && v <= 6),
    seal: nullable(isSeal),
  },
  custom_comments: { id, officer, body: text(120) },
} satisfies { [K in keyof Rows]: Record<keyof Rows[K], Check> };

function isRow<K extends keyof Rows>(table: K, value: unknown): value is Rows[K] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const fields: Record<string, Check> = schema[table];
  return Object.keys(value).length === Object.keys(fields).length &&
    Object.entries(fields).every(([key, valid]) => valid((value as Record<string, unknown>)[key]));
}

function checkSize(text: string) {
  if (text.length > MAX_BACKUP_BYTES || new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) {
    throw new Error('备份文件过大，请使用不超过 10 兆的文字备份');
  }
}

function parseBackup(text: string) {
  checkSize(text);
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('备份内容残缺，请重新选择导出的文件');
  }
  if (!data || (data.version !== 1 && data.version !== 2)) {
    throw new Error('备份版本不兼容，请检查文件或更新应用');
  }
  const { vaults, slips, custom_comments } = data;
  let settings = data.settings;
  if (data.version === 1) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings) || 'seal' in settings) {
      throw new Error('旧版备份的设置格式不符');
    }
    settings = { ...settings, seal: 'standard' };
  }
  if (Object.keys(data).length !== 5 || !isRow('settings', settings) ||
      !Array.isArray(vaults) || !vaults.every(v => isRow('vaults', v)) ||
      !Array.isArray(slips) || !slips.every(s => isRow('slips', s)) ||
      !Array.isArray(custom_comments) || !custom_comments.every(c => isRow('custom_comments', c))) {
    throw new Error('备份字段缺失或格式不符，请使用原始备份文件');
  }
  const selected = vaults.find(v => v.id === settings.active_vault_id && v.archived_ms === null);
  if (!selected && (vaults.length || settings.intro_step >= 3 || settings.active_vault_id !== null)) {
    throw new Error('备份中缺少使用中的心愿罐');
  }
  if (settings.salary_mode === 'monthly') {
    let rate: number;
    try {
      rate = hourlyFen(settings.monthly_fen ?? 0, settings.month_minutes);
    } catch {
      throw new Error('备份中的月薪或工时无效');
    }
    if (settings.hourly_fen !== rate) throw new Error('备份中的月薪与时薪不符');
  } else if (!money(settings.hourly_fen)) {
    throw new Error('备份中的时薪超出范围');
  }
  if (slips.some(s => s.decided_ms !== null && s.case_year !== beijingYear(s.decided_ms))) {
    throw new Error('备份中的批复年份不符');
  }
  return { settings, vaults, slips, custom_comments };
}

export async function exportBackup(db: SQLiteDatabase) {
  const data = await writeTransaction(db, async tx => ({
    version: 2,
    settings: await tx.getFirstAsync<Settings>(`SELECT ${Object.keys(schema.settings)} FROM settings WHERE id=1`),
    vaults: await tx.getAllAsync<Vault>(`SELECT ${Object.keys(schema.vaults)} FROM vaults ORDER BY id`),
    slips: await tx.getAllAsync<Rows['slips']>(
      `SELECT ${Object.keys(schema.slips)} FROM slips WHERE origin='own' ORDER BY id`,
    ),
    custom_comments: await tx.getAllAsync<CustomComment>(
      `SELECT ${Object.keys(schema.custom_comments)} FROM custom_comments ORDER BY id`,
    ),
  }));
  const text = JSON.stringify(data);
  checkSize(text);
  return text;
}

async function insert<K extends keyof Rows>(tx: SQLiteDatabase, table: K, rows: Rows[K][]) {
  const fields = Object.keys(schema[table]) as (keyof Rows[K])[];
  const placeholders = '(' + fields.map(() => '?').join(',') + ')';
  // Keep the total below SQLite's 999-variable limit on older builds.
  for (let i = 0; i < rows.length; i += 40) {
    const batch = rows.slice(i, i + 40);
    await tx.runAsync(
      `INSERT INTO ${table}(${fields.join(',')}) VALUES ${batch.map(() => placeholders).join(',')}`,
      ...batch.flatMap(row => fields.map(key => row[key] as string | number | null)),
    );
  }
}

async function clearLedger(tx: SQLiteDatabase) {
  await tx.execAsync(`
    DELETE FROM slips; DELETE FROM custom_comments; DELETE FROM settings; DELETE FROM vaults;
    UPDATE account SET inbox_cursor=0;
  `);
}

export async function importBackup(db: SQLiteDatabase, text: string, pro = false) {
  const data = parseBackup(text);
  if (!pro) data.settings.theme = 'light';
  data.settings.seal = defaultSeal(data.settings.seal, pro);
  try {
    await writeTransaction(db, async tx => {
      await clearLedger(tx);
      await insert(tx, 'vaults', data.vaults);
      await insert(tx, 'settings', [data.settings]);
      await insert(tx, 'slips', data.slips);
      await insert(tx, 'custom_comments', data.custom_comments);
      // The exclusive connection may have foreign_keys off. Verify before COMMIT.
      if (await tx.getFirstAsync('PRAGMA foreign_key_check')) throw new Error('备份引用了不存在的心愿罐');
    });
  } catch {
    throw new Error('备份记录冲突、关联缺失或写入失败，已保留原有数据');
  }
}

export function clearData(db: SQLiteDatabase, includeRedemptions = false) {
  return writeTransaction(db, async tx => {
    await clearLedger(tx);
    if (includeRedemptions) await tx.runAsync('DELETE FROM redemptions');
    await tx.runAsync('INSERT INTO settings(id) VALUES(1)');
  });
}
