import type { SQLiteDatabase } from 'expo-sqlite';
import { beijingYear, hourlyFen, MAX_FEN } from '../domain/conversion.ts';
import {
  cleanText, encodeMessage, isCategory, requestIdFromBytes, type ReplyData, type RequestData,
} from '../domain/protocol.ts';
import {
  canUseSeal, defaultSeal, isSeal, type Officer, type ReviewMethod, type Settings, type Slip, type Vault,
} from './types.ts';
import { writeTransaction } from './transaction.ts';
export { seals } from './types.ts';

const defaultName = '心愿小金库';
const defaultGoal = 300_000;

function requirePro(pro: boolean) {
  if (!pro) throw new Error('这项功能需要终身正式编制');
}

function checkSeal(value: unknown, pro: boolean) {
  if (!isSeal(value)) throw new Error('请选择有效印章');
  if (!canUseSeal(value, pro)) throw new Error('这枚印章需要终身正式编制');
  return value;
}

function checkText(value: string, max: number, label: string, optional = false) {
  if (!cleanText(value, max) || (!optional && !value.trim())) {
    throw new Error(`${label}请填写${optional ? '不超过' : '1 至 '}${max} 字的单行文字`);
  }
}

function checkMoney(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_FEN) {
    throw new Error('金额应为 0.01 至 99999999.99 元');
  }
}

async function readSettings(tx: SQLiteDatabase) {
  const settings = await tx.getFirstAsync<Settings>('SELECT * FROM settings WHERE id=1');
  if (!settings) throw new Error('请先完成本机设置');
  return settings;
}

async function activate(tx: SQLiteDatabase, id: string) {
  const updated = await tx.runAsync(
    `UPDATE settings SET active_vault_id=? WHERE id=1
     AND EXISTS(SELECT 1 FROM vaults WHERE id=? AND archived_ms IS NULL)`,
    id, id,
  );
  if (!updated.changes) throw new Error('心愿罐已归档或不存在');
}

async function insertVault(tx: SQLiteDatabase, name: string, targetFen: number, now: number) {
  checkText(name, 40, '心愿');
  checkMoney(targetFen);
  const vault = await tx.getFirstAsync<Vault>(
    `INSERT INTO vaults(id,name,target_fen,created_ms)
     VALUES(lower(hex(randomblob(16))),?,?,?) RETURNING *`,
    name.trim(), targetFen, now,
  );
  if (!vault) throw new Error('心愿罐创建失败');
  await activate(tx, vault.id);
  return vault;
}

async function currentVault(tx: SQLiteDatabase, now: number, name = defaultName, targetFen = defaultGoal) {
  const active = await tx.getFirstAsync<Vault & { selected: number }>(
    `SELECT v.*, v.id IS s.active_vault_id AS selected
     FROM vaults v JOIN settings s ON s.id=1 WHERE v.archived_ms IS NULL
     ORDER BY selected DESC, v.created_ms, v.id LIMIT 1`,
  );
  if (!active) return insertVault(tx, name, targetFen, now);
  const { selected, ...vault } = active;
  if (!selected) await activate(tx, vault.id);
  return vault;
}

export function ensureActiveVault(db: SQLiteDatabase, now = Date.now()) {
  return writeTransaction(db, tx => currentVault(tx, now));
}

export function setupVault(db: SQLiteDatabase, name = defaultName, targetFen = defaultGoal, now = Date.now()) {
  return writeTransaction(db, async tx => {
    const vault = await currentVault(tx, now, name, targetFen);
    await tx.runAsync('UPDATE settings SET intro_step=3 WHERE id=1 AND intro_step<3');
    return vault;
  });
}

export function createVault(db: SQLiteDatabase, name: string, targetFen: number, pro: boolean, now = Date.now()) {
  return writeTransaction(db, async tx => {
    if (await tx.getFirstAsync('SELECT 1 FROM vaults WHERE archived_ms IS NULL LIMIT 1')) requirePro(pro);
    return insertVault(tx, name, targetFen, now);
  });
}

export function updateVault(db: SQLiteDatabase, id: string, name: string, targetFen: number) {
  return writeTransaction(db, async tx => {
    checkText(name, 40, '心愿');
    checkMoney(targetFen);
    const vault = await tx.getFirstAsync<Vault>(
      'UPDATE vaults SET name=?, target_fen=? WHERE id=? AND archived_ms IS NULL RETURNING *',
      name.trim(), targetFen, id,
    );
    if (!vault) throw new Error('心愿已归档或不存在');
    return vault;
  });
}

export function reassignSlipVault(db: SQLiteDatabase, slipId: string, targetVaultId: string) {
  return writeTransaction(db, async tx => {
    const target = await tx.getFirstAsync('SELECT 1 FROM vaults WHERE id=? AND archived_ms IS NULL', targetVaultId);
    if (!target) throw new Error('心愿罐已归档或不存在');
    const moved = await tx.getFirstAsync<Slip>(
      `UPDATE slips SET vault_id=? WHERE id=? AND origin='own' AND status='vetoed'
       AND vault_id<>? RETURNING *`,
      targetVaultId, slipId, targetVaultId,
    );
    if (!moved) throw new Error('该笔入账无法改记');
    return moved;
  });
}

export async function selectVault(db: SQLiteDatabase, id: string, pro: boolean) {
  requirePro(pro);
  await writeTransaction(db, tx => activate(tx, id));
}

export function archiveVault(db: SQLiteDatabase, id: string, now = Date.now()) {
  return writeTransaction(db, async tx => {
    const result = await tx.runAsync(
      `UPDATE vaults SET archived_ms=? WHERE id=? AND archived_ms IS NULL
         AND EXISTS(SELECT 1 FROM vaults WHERE id<>? AND archived_ms IS NULL)`,
      now, id, id,
    );
    if (!result.changes) throw new Error('至少保留一个未归档的心愿罐');
    await currentVault(tx, now);
  });
}

export async function saveSettings(
  db: SQLiteDatabase,
  patch: Partial<Omit<Settings, 'id' | 'active_vault_id'>>,
  pro = false,
) {
  if (patch.theme === 'dark') requirePro(pro);
  if ('seal' in patch) checkSeal(patch.seal, pro);
  await writeTransaction(db, async tx => {
    const s = { ...await readSettings(tx), ...patch };
    if (s.salary_mode === 'monthly') {
      s.hourly_fen = hourlyFen(s.monthly_fen ?? 0, s.month_minutes);
    } else {
      checkMoney(s.hourly_fen);
    }
    checkMoney(s.tea_fen);
    if (s.monthly_fen !== null) checkMoney(s.monthly_fen);
    if (s.intro_step >= 3 && !s.active_vault_id) await currentVault(tx, Date.now());
    await tx.runAsync(
      `UPDATE settings SET salary_mode=?, hourly_fen=?, monthly_fen=?, month_minutes=?,
         tea_fen=?, officer=?, theme=?, muted=?, intro_step=?, seal=? WHERE id=1`,
      s.salary_mode, s.hourly_fen, s.monthly_fen, s.month_minutes,
      s.tea_fen, s.officer, s.theme, s.muted, s.intro_step, s.seal,
    );
  });
}

export async function addComment(db: SQLiteDatabase, officer: Officer, body: string, pro: boolean) {
  requirePro(pro);
  checkText(body, 120, '批语');
  await writeTransaction(db, async tx => {
    const result = await tx.runAsync(
      `INSERT INTO custom_comments(id,officer,body) VALUES(lower(hex(randomblob(16))),?,?)
       ON CONFLICT(officer,body) DO NOTHING`,
      officer, body.trim(),
    );
    if (!result.changes) throw new Error('这位审批官已有这条批语');
  });
}

export function removeComment(db: SQLiteDatabase, id: string) {
  return writeTransaction(db, async tx => {
    await tx.runAsync('DELETE FROM custom_comments WHERE id=?', id);
  });
}

export interface Draft {
  title: string;
  price_fen: number;
  category: string;
  reason?: string;
  image_path?: string | null;
  method?: ReviewMethod;
  officer?: Officer;
}

type SlipFields = Pick<Draft, 'title' | 'price_fen' | 'category' | 'reason' | 'image_path'>;

function checkSlipFields(draft: SlipFields) {
  checkText(draft.title, 60, '商品名');
  checkText(draft.reason ?? '', 120, '理由', true);
  checkMoney(draft.price_fen);
  if (!isCategory(draft.category)) throw new Error('请选择商品分类');
  if (draft.image_path != null && (typeof draft.image_path !== 'string' ||
      !/^[\w-]{1,128}\.(jpe?g|webp|png|heic|heif|avif|gif)$/i.test(draft.image_path))) {
    throw new Error('图片路径无效，请重新选择');
  }
  return [draft.title.trim(), draft.price_fen, draft.category, draft.reason?.trim() ?? '', draft.image_path ?? null] as const;
}

// Call inside a write transaction so the vault and settings snapshots are consistent.
export async function insertSlip(tx: SQLiteDatabase, draft: Draft, now: number, origin: Slip['origin'],
  request?: { requestId: string; crc: string }) {
  const fields = checkSlipFields(draft);
  const vault = origin === 'own' ? await currentVault(tx, now) : null;
  const s = await readSettings(tx);
  const method = draft.method ?? 'local';
  const slip = await tx.getFirstAsync<Slip>(
    `INSERT INTO slips(id,origin,title,price_fen,category,reason,image_path,created_ms,
       vault_id,hourly_fen,tea_fen,target_fen,method,officer,request_id,request_crc)
     VALUES(lower(hex(randomblob(16))),?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`,
    origin, ...fields, now, vault?.id ?? null, s.hourly_fen, s.tea_fen,
    vault?.target_fen ?? null, method, method === 'local' ? draft.officer ?? s.officer : null,
    request?.requestId ?? null, request?.crc ?? null,
  );
  if (!slip) throw new Error('递交失败，请重试');
  return slip;
}

export function createSlip(db: SQLiteDatabase, draft: Draft, now = Date.now()) {
  return writeTransaction(db, tx => insertSlip(tx, draft, now, 'own'));
}

export async function updateSlip(db: SQLiteDatabase, id: string, patch: Partial<SlipFields>,
  onOrphan?: (oldFileName: string) => void) {
  const { slip, orphan } = await writeTransaction(db, async tx => {
    const previous = await tx.getFirstAsync<Slip>(
      `SELECT * FROM slips WHERE id=? AND origin='own' AND status IN ('pending','cooling') AND sync_state IS NULL`, id,
    );
    if (!previous) throw new Error('该折子无法编辑');
    // Omitted fields keep their values. Only an explicit null removes a picture.
    const { title = previous.title, price_fen = previous.price_fen, category = previous.category,
      reason = previous.reason, image_path = previous.image_path } = patch;
    const fields = checkSlipFields({ title, price_fen, category, reason, image_path });
    // A reply to the original request must not authorize a different product or price.
    const slip = await tx.getFirstAsync<Slip>(
      `UPDATE slips SET title=?, price_fen=?, category=?, reason=?, image_path=?, request_id=NULL, request_crc=NULL
       WHERE id=? AND origin='own' AND status IN ('pending','cooling') AND sync_state IS NULL RETURNING *`,
      ...fields, id,
    );
    if (!slip) throw new Error('折子状态已变');
    const old = previous.image_path;
    const orphan = old && old !== slip.image_path &&
      !await tx.getFirstAsync('SELECT 1 FROM slips WHERE image_path=? LIMIT 1', old) ? old : null;
    return { slip, orphan };
  });
  // Files are outside SQLite. Leave the original intact if the write or COMMIT failed.
  if (orphan) onOrphan?.(orphan);
  return slip;
}

export function coolSlip(db: SQLiteDatabase, id: string, now = Date.now()) {
  return writeTransaction(db, async tx => {
    const result = await tx.runAsync(
      `UPDATE slips SET status='cooling', cooled_ms=?
         WHERE id=? AND origin='own' AND status='pending' AND sync_state IS NULL`,
      now, id,
    );
    if (!result.changes) throw new Error('只能将自己待批的折子放进冷静柜');
  });
}

export function reissueSlip(db: SQLiteDatabase, id: string) {
  return writeTransaction(db, async tx => {
    const slip = await tx.getFirstAsync<Slip>(
      `UPDATE slips SET status='pending', cooled_ms=NULL
       WHERE id=? AND origin='own' AND status='cooling' AND sync_state IS NULL RETURNING *`, id,
    );
    if (!slip) throw new Error('折子不在冷静柜');
    return slip;
  });
}

async function release(tx: SQLiteDatabase, now: number) {
  const result = await tx.runAsync(
    "UPDATE slips SET status='pending', cooled_ms=NULL WHERE status='cooling' AND due_ms<=?",
    now,
  );
  return result.changes;
}

export function releaseDue(db: SQLiteDatabase, now = Date.now()) {
  return writeTransaction(db, tx => release(tx, now));
}

export interface Stamp {
  decision: 'vetoed' | 'approved';
  comment: string;
  angle: number;
  seal?: string;
  officer?: Officer | null;
  method?: ReviewMethod;
  pro?: boolean;
  request_id?: string;
  request_crc?: string;
}

function assertPending(slip: Slip | null): asserts slip is Slip {
  if (!slip) throw new Error('没有匹配的折子');
  if (slip.status === 'cooling') throw new Error('这张折子仍在冷静柜中');
  if (slip.status !== 'pending') throw new Error('折子已经结案，不能重复盖章');
  if (slip.sync_state) throw new Error('好友审批中的折子请通过联网审批处理');
}

function assertReceipt(slip: Slip, requestId?: string, requestCrc?: string) {
  if (slip.origin !== 'own' || slip.method !== 'remote' || !requestId || !requestCrc ||
      slip.request_id !== requestId || slip.request_crc !== requestCrc) {
    throw new Error('批复与本机请示不匹配');
  }
}

export async function stampSlip(db: SQLiteDatabase, id: string, stamp: Stamp, now = Date.now()) {
  checkText(stamp.comment, 120, '批语', true);
  const pro = stamp.pro === true;
  const chosen = stamp.seal === undefined ? undefined : checkSeal(stamp.seal, pro);
  if (!Number.isFinite(stamp.angle) || stamp.angle < -8 || stamp.angle > 6) throw new Error('印章角度无效');
  if (!['vetoed', 'approved'].includes(stamp.decision)) throw new Error('请先选择判决');

  return writeTransaction(db, async tx => {
    await release(tx, now);
    const slip = await tx.getFirstAsync<Slip>('SELECT * FROM slips WHERE id=?', id);
    assertPending(slip);
    const method = slip.origin === 'guest' ? 'remote' : stamp.method ?? slip.method;
    const receipt = slip.origin === 'own' && method === 'remote';
    if (receipt || stamp.request_id != null || stamp.request_crc != null) {
      assertReceipt(slip, stamp.request_id, stamp.request_crc);
      if (!receipt) throw new Error('请按原批复确认');
    }
    const officer = method === 'local' ? stamp.officer ?? slip.officer : null;
    const seal = chosen ?? defaultSeal((await readSettings(tx)).seal, pro);
    const comment = stamp.comment.trim() || (method === 'proxy' ? '微信好友批复' : '');
    const fields = [stamp.decision, comment, now, stamp.angle, seal, method, officer] as const;
    let result: Slip | null;
    if (slip.origin === 'own') {
      const year = beijingYear(now);
      result = await tx.getFirstAsync<Slip>(
        `UPDATE slips SET status=?, comment=?, decided_ms=?, angle_deg=?, seal=?, method=?, officer=?,
           case_year=?, case_no=(SELECT COALESCE(MAX(case_no),0)+1 FROM slips WHERE case_year=?)
         WHERE id=? AND origin='own' AND status='pending'
           AND (?=0 OR (method='remote' AND request_id=? AND request_crc=?))
         RETURNING *`,
        ...fields, year, year, id, Number(receipt), stamp.request_id ?? null, stamp.request_crc ?? null,
      );
    } else {
      result = await tx.getFirstAsync<Slip>(
        `UPDATE slips SET status=?, comment=?, decided_ms=?, angle_deg=?, seal=?, method=?, officer=?
         WHERE id=? AND origin IN ('guest','demo') AND status='pending' RETURNING *`,
        ...fields, id,
      );
    }
    if (!result) throw new Error('折子状态已变，请重新打开');
    return result;
  });
}

export async function loadDemos(db: SQLiteDatabase, now = Date.now()) {
  if (typeof __DEV__ === 'undefined' || __DEV__ !== true) throw new Error('仅开发版可载入样品');
  const demos: Draft[] = [
    { title: '桌面迷你华夫饼机', category: 'home', price_fen: 29900,
      reason: '凌晨一点刷到了开箱，突然想每天做早饭。' },
    { title: '静音机械键盘', category: 'tech', price_fen: 59900,
      reason: '不换这把奶油轴，明天那份周报真敲不动。' },
    { title: '周末陶艺体验课', category: 'hobby', price_fen: 16800,
      reason: '想亲手捏个杯子，拯救一下天天加班的自己。' },
  ];
  return writeTransaction(db, async tx => {
    await tx.runAsync("DELETE FROM slips WHERE origin='demo'");
    const samples: Slip[] = [];
    for (const [index, demo] of demos.entries()) {
      samples.push(await insertSlip(tx, demo, now - index * 60000, 'demo'));
    }
    return samples;
  });
}

export function clearDemos(db: SQLiteDatabase) {
  return writeTransaction(db, async tx => {
    await tx.runAsync("DELETE FROM slips WHERE origin='demo'");
  });
}

export function requestText(slip: Slip) {
  assertPending(slip);
  if (slip.origin !== 'own' || !slip.request_id) throw new Error('请先准备请示图');
  if (!isCategory(slip.category)) throw new Error('请选择商品分类');
  const text = encodeMessage({
    kind: 'request', requestId: slip.request_id, createdMs: slip.created_ms, title: slip.title,
    priceFen: slip.price_fen, category: slip.category, reason: slip.reason,
  });
  if (slip.request_crc && slip.request_crc !== text.slice(-8)) throw new Error('原请示内容已变，请重新递交');
  return text;
}

export function prepareRequest(db: SQLiteDatabase, id: string, bytes: Uint8Array) {
  return writeTransaction(db, async tx => {
    const slip = await tx.getFirstAsync<Slip>(
      "SELECT * FROM slips WHERE id=? AND origin='own'", id,
    );
    assertPending(slip);
    const requestId = slip.request_id ?? requestIdFromBytes(bytes);
    const text = requestText({ ...slip, request_id: requestId });
    if (slip.request_id === null) {
      await tx.runAsync(
        `UPDATE slips SET method='remote', officer=NULL, request_id=?, request_crc=?
         WHERE id=? AND origin='own' AND status='pending'`,
        requestId, text.slice(-8), id,
      );
    }
    return text;
  });
}

export function receiveRequest(db: SQLiteDatabase, message: RequestData & { crc: string }) {
  return writeTransaction(db, async tx => {
    const found = await tx.getFirstAsync<Slip>('SELECT * FROM slips WHERE request_id=?', message.requestId);
    if (found) {
      if (found.origin !== 'guest') throw new Error('这是自己的请示，请转给对方盖章');
      if (found.request_crc !== message.crc || found.title !== message.title.trim() ||
          found.price_fen !== message.priceFen || found.category !== message.category ||
          found.reason !== message.reason.trim() || found.created_ms !== message.createdMs) {
        throw new Error('请示编号冲突，请核对原折');
      }
      return found;
    }
    return insertSlip(tx, {
      title: message.title, price_fen: message.priceFen, category: message.category,
      reason: message.reason, method: 'remote',
    }, message.createdMs, 'guest', message);
  });
}

export function replyText(slip: Slip) {
  if (slip.origin !== 'guest' || slip.cloud_id || !slip.request_id || !slip.request_crc || slip.comment === null ||
      (slip.status !== 'approved' && slip.status !== 'vetoed')) {
    throw new Error('请先给对方的请示盖章');
  }
  return encodeMessage({
    kind: 'reply', requestId: slip.request_id, requestCrc: slip.request_crc,
    decision: slip.status, comment: slip.comment,
  });
}

export function matchReply(db: SQLiteDatabase, reply: ReplyData, now = Date.now()) {
  return writeTransaction(db, async tx => {
    await release(tx, now);
    const slip = await tx.getFirstAsync<Slip>(
      "SELECT * FROM slips WHERE request_id=? AND origin='own'", reply.requestId,
    );
    assertPending(slip);
    assertReceipt(slip, reply.requestId, reply.requestCrc);
    return slip;
  });
}
