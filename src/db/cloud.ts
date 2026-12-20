import type { SQLiteDatabase } from 'expo-sqlite';
import type { Approval, Friend, Friends, Invitation, Profile } from '../cloud/contracts.ts';
import { beijingYear } from '../domain/conversion.ts';
import { cleanText } from '../domain/protocol.ts';
import { insertSlip, type Draft } from './slips.ts';
import { writeTransaction } from './transaction.ts';
import { isSeal, type Slip } from './types.ts';

export type Account = Profile & {
  sync_cursor: number;
  inbox_cursor: number;
  signature: string | null;
};

export function readAccount(db: SQLiteDatabase) {
  return db.getFirstAsync<Account>(
    'SELECT user_id, code, nickname, avatar, sync_cursor, inbox_cursor, signature FROM account WHERE id=1',
  );
}

async function requireAccount(tx: SQLiteDatabase, userId: string) {
  const account = await readAccount(tx);
  if (!account || account.user_id !== userId) throw new Error('账号已变更');
  return account;
}

const detachPending = `UPDATE slips SET method='local', officer=(SELECT officer FROM settings WHERE id=1),
  cloud_id=NULL, cloud_user_id=NULL, friend_id=NULL, friend_name=NULL, sync_state=NULL, photo_data_url=NULL
  WHERE origin='own' AND status='pending' AND sync_state IS NOT NULL`;

async function detachAccount(tx: SQLiteDatabase) {
  // Keep the device ledger and immutable verdicts. Only incoming cloud copies belong to the session.
  await tx.execAsync(`
    DELETE FROM slips WHERE origin='guest' AND cloud_user_id IS NOT NULL;
    ${detachPending};
    DELETE FROM friends;
    DELETE FROM account;
  `);
}

export function clearAccount(db: SQLiteDatabase) {
  return writeTransaction(db, detachAccount);
}

export function saveAccount(db: SQLiteDatabase, profile: Profile) {
  return writeTransaction(db, async tx => {
    const previous = await readAccount(tx);
    if (previous && previous.user_id !== profile.user_id) await detachAccount(tx);
    await tx.runAsync(
      `INSERT INTO account(id,user_id,code,nickname,avatar) VALUES(1,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET code=excluded.code,nickname=excluded.nickname,avatar=excluded.avatar`,
      profile.user_id, profile.code, profile.nickname, profile.avatar,
    );
  });
}

export function setSignature(db: SQLiteDatabase, userId: string, signature: string | null) {
  return writeTransaction(db, async tx => {
    const result = await tx.runAsync('UPDATE account SET signature=? WHERE user_id=?', signature, userId);
    if (!result.changes) throw new Error('账号已变更');
  });
}

export async function readFriends(db: SQLiteDatabase): Promise<Friends> {
  const rows = await db.getAllAsync<Friend & { list: keyof Friends }>(
    `SELECT list,id,user_id,code,nickname,avatar,message,remark FROM friends
     WHERE owner_id=(SELECT user_id FROM account) ORDER BY rowid`,
  );
  const result: Friends = { friends: [], incoming: [], outgoing: [] };
  for (const { list, ...friend } of rows) result[list].push(friend);
  return result;
}

export function saveFriends(db: SQLiteDatabase, userId: string, data: Friends) {
  return writeTransaction(db, async tx => {
    await requireAccount(tx, userId);
    await tx.runAsync('DELETE FROM friends WHERE owner_id=?', userId);
    for (const list of ['friends', 'incoming', 'outgoing'] as const) {
      for (const friend of data[list]) {
        await tx.runAsync(
          `INSERT INTO friends(owner_id,list,id,user_id,code,nickname,avatar,remark,message)
           VALUES(?,?,?,?,?,?,?,?,?)`,
          userId, list, friend.id, friend.user_id, friend.code, friend.nickname, friend.avatar,
          friend.remark, friend.message,
        );
      }
    }
  });
}

export function markApprovalRead(db: SQLiteDatabase, id: string) {
  return writeTransaction(db, async tx => {
    await tx.runAsync(
      `UPDATE slips SET read_ms=? WHERE id=? AND origin='guest' AND sync_state='waiting' AND read_ms IS NULL
       AND cloud_user_id=(SELECT user_id FROM account)`,
      Date.now(), id,
    );
  });
}

function checkPhoto(url: string | null | undefined) {
  if (url == null) return;
  const prefix = 'data:image/jpeg;base64,';
  if (typeof url !== 'string' || url.length > prefix.length + 245760 ||
      (url.length - prefix.length) % 4 || !url.startsWith(prefix + '/9j/') ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(url.slice(prefix.length))) {
    throw new Error('照片过大或格式有误');
  }
}

async function queueForFriend(tx: SQLiteDatabase, userId: string, slipId: string, friend: Friend,
  photoDataUrl: string | null) {
  await requireAccount(tx, userId);
  checkPhoto(photoDataUrl);
  const peer = await tx.getFirstAsync<Friend>(
    "SELECT * FROM friends WHERE owner_id=? AND id=? AND user_id=? AND list='friends'",
    userId, friend.id, friend.user_id,
  );
  if (!peer) throw new Error('请先添加好友');
  const queued = await tx.getFirstAsync<Slip>(
    `UPDATE slips SET status='pending', cooled_ms=NULL, method='remote', officer=NULL,
       request_id=NULL, request_crc=NULL, cloud_user_id=?, friend_id=?, friend_name=?,
       photo_data_url=?, sync_state='queued'
     WHERE id=? AND origin='own' AND status IN ('cooling','pending') AND sync_state IS NULL RETURNING *`,
    userId, peer.user_id, peer.remark || peer.nickname, photoDataUrl, slipId,
  );
  if (!queued) throw new Error('该折子无法转交');
  return queued;
}

export function queueApproval(db: SQLiteDatabase, userId: string, draft: Draft, friend: Friend,
  photoDataUrl: string | null) {
  return writeTransaction(db, async tx => {
    const slip = await insertSlip(tx, { ...draft, method: 'remote' }, Date.now(), 'own');
    return queueForFriend(tx, userId, slip.id, friend, photoDataUrl);
  });
}

export function queueExistingApproval(db: SQLiteDatabase, userId: string, slipId: string, friend: Friend,
  photoDataUrl: string | null) {
  return writeTransaction(db, tx => queueForFriend(tx, userId, slipId, friend, photoDataUrl));
}

// The same local id is the idempotency key when delivery succeeded but the reply was lost.
export function queuedApprovals(db: SQLiteDatabase, userId: string) {
  return db.getAllAsync<Invitation>(
    `SELECT id AS client_slip_id, friend_id AS friend_user_id, title, price_fen, category,
       reason, photo_data_url, created_ms
     FROM slips WHERE sync_state='queued' AND cloud_user_id=? AND cloud_user_id=(SELECT user_id FROM account)
     ORDER BY created_ms, id`, userId,
  );
}

// The ledger may have been restored or cleared after the sending loop took its snapshot.
export async function isQueuedApproval(db: SQLiteDatabase, userId: string, clientSlipId: string) {
  return !!await db.getFirstAsync(
    `SELECT 1 FROM slips WHERE id=? AND sync_state='queued' AND cloud_user_id=?
       AND cloud_user_id=(SELECT user_id FROM account)`,
    clientSlipId, userId,
  );
}

// Only use after a definite refusal, never on timeout or a lost response.
export function releaseQueuedApproval(db: SQLiteDatabase, userId: string, clientSlipId: string) {
  return writeTransaction(db, async tx => {
    await requireAccount(tx, userId);
    await tx.runAsync(`${detachPending} AND sync_state='queued' AND cloud_user_id=? AND id=?`, userId, clientSlipId);
  });
}

type Direction = 'inbox' | 'sync';

function validTime(ms: number) {
  return Number.isSafeInteger(ms) && ms >= 0 && beijingYear(ms) <= 9999;
}

function checkApproval(userId: string, item: Approval, direction: Direction) {
  const owner = direction === 'sync' ? item.sender_id : item.friend_user_id;
  if (owner !== userId || item.sender_id === item.friend_user_id) throw new Error('审批与当前账号不匹配');
  if (![item.sender_id, item.friend_user_id, item.cloud_id, item.client_slip_id].every(
    id => cleanText(id, 128) && id.trim().length > 0,
  ) || !validTime(item.created_ms) || !validTime(item.updated_ms)
    || !cleanText(item.sender_name, 16) || !item.sender_name.trim()) {
    throw new Error('收到的好友折子信息不完整');
  }
  checkPhoto(item.photo_data_url);
  if (item.status !== 'pending' && (
    !['vetoed', 'approved'].includes(item.status) || !validTime(item.decided_ms) ||
    !cleanText(item.comment, 120) || !isSeal(item.seal) || !Number.isFinite(item.angle_deg) ||
    item.angle_deg < -8 || item.angle_deg > 6
  )) throw new Error('收到的批复信息有误');
}

async function insertGuest(tx: SQLiteDatabase, item: Approval) {
  const local = await insertSlip(tx, {
    title: item.title, category: item.category, price_fen: item.price_fen, reason: item.reason, method: 'remote',
  }, item.created_ms, 'guest');
  const guest = await tx.getFirstAsync<Slip>(
    `UPDATE slips SET cloud_user_id=?, cloud_id=?, guest_client_id=?, friend_id=?,
       friend_name=COALESCE((SELECT NULLIF(remark,'') FROM friends WHERE owner_id=? AND user_id=?), ?),
       photo_data_url=?, sync_state='waiting'
     WHERE id=? RETURNING *`,
    item.friend_user_id, item.cloud_id, item.client_slip_id, item.sender_id,
    item.friend_user_id, item.sender_id, item.sender_name, item.photo_data_url ?? null, local.id,
  );
  if (!guest) throw new Error('接收好友折子失败');
  return guest;
}

async function applyApproval(tx: SQLiteDatabase, userId: string, item: Approval, direction: Direction) {
  checkApproval(userId, item, direction);
  const own = direction === 'sync';
  let slip = own
    ? await tx.getFirstAsync<Slip>(
      'SELECT * FROM slips WHERE cloud_user_id=? AND (id=? OR cloud_id=?)', userId, item.client_slip_id, item.cloud_id,
    )
    : await tx.getFirstAsync<Slip>('SELECT * FROM slips WHERE cloud_user_id=? AND cloud_id=?', userId, item.cloud_id);

  // An account can be restored without its device ledger. Never fabricate a vault or book an orphan.
  if (!slip) {
    if (own) return null;
    slip = await insertGuest(tx, item);
    if (item.status === 'pending') return slip;
  }
  const matchesId = own
    ? slip.origin === 'own' && slip.id === item.client_slip_id
    : slip.origin === 'guest' && slip.guest_client_id === item.client_slip_id;
  if (!matchesId
    || slip.friend_id !== (own ? item.friend_user_id : item.sender_id)
    || (slip.cloud_id !== null && slip.cloud_id !== item.cloud_id) || slip.title !== item.title
    || slip.price_fen !== item.price_fen || slip.category !== item.category
    || slip.reason !== item.reason || slip.created_ms !== item.created_ms) {
    throw new Error('批复与本机折子不匹配');
  }
  if (slip.sync_state === 'synced') return null;
  if (item.status === 'pending') {
    if (slip.sync_state !== 'queued') return null;
    return tx.getFirstAsync<Slip>(
      `UPDATE slips SET sync_state='waiting', cloud_id=?, photo_data_url=NULL
       WHERE id=? AND sync_state='queued' RETURNING *`, item.cloud_id, slip.id,
    );
  }

  // Delivery can skip 'waiting' if the first acknowledgement was lost. Only the owner's
  // copy gets a case number; the existing savings view keeps the original vault snapshot.
  const year = beijingYear(item.decided_ms);
  return tx.getFirstAsync<Slip>(
    `UPDATE slips SET sync_state='synced', cloud_id=?, status=?, comment=?, decided_ms=?, angle_deg=?, seal=?,
       photo_data_url=CASE WHEN origin='guest' THEN photo_data_url END,
       case_year=CASE WHEN origin='own' THEN ? END,
       case_no=CASE WHEN origin='own' THEN (SELECT COALESCE(MAX(case_no),0)+1 FROM slips WHERE case_year=?) END
     WHERE id=? AND status='pending' AND cloud_user_id=? RETURNING *`,
    item.cloud_id, item.status, item.comment, item.decided_ms, item.angle_deg, item.seal, year, year, slip.id, userId,
  );
}

export function applyApprovals(db: SQLiteDatabase, userId: string, items: Approval[], direction: Direction,
  cursor?: number, since?: number) {
  return writeTransaction(db, async tx => {
    const account = await requireAccount(tx, userId);
    const field = direction === 'sync' ? 'sync_cursor' : 'inbox_cursor';
    // Import or clear may reset a feed while its request is in flight. Don't skip the first page.
    if (since !== undefined && account[field] < since) throw new Error('本机账本已更新，请重新同步');
    const changed = new Map<string, Slip>();
    for (const item of items) {
      const slip = await applyApproval(tx, userId, item, direction);
      if (slip) changed.set(slip.id, slip);
    }
    if (cursor !== undefined) {
      if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('同步进度异常');
      await tx.runAsync(`UPDATE account SET ${field}=MAX(${field},?) WHERE user_id=?`, cursor, userId);
    }
    return [...changed.values()];
  });
}
