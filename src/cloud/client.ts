import type { SQLiteDatabase } from 'expo-sqlite';
import { verified, type BillingProvider } from '../billing/BillingProvider.ts';
import {
  applyApprovals, clearAccount, isQueuedApproval, queueApproval, queueExistingApproval, queuedApprovals,
  readAccount, readFriends, releaseQueuedApproval, saveAccount, saveFriends, setSignature,
} from '../db/cloud.ts';
import type { Draft } from '../db/slips.ts';
import type { Slip } from '../db/types.ts';
import type {
  Approval, Changes, Decision, Entitlement, Friend, Friends, Lookup, Profile, RedeemResult, Session,
} from './contracts.ts';

type Identity = Pick<Session, 'user_id' | 'token' | 'public_key'> & { endpoint: string };
type Upgrade = { sourceApi: string; sourceKey: string; targetApi: string; targetKey: string };
type Options = {
  url: string;
  development?: boolean;
  pinnedKey?: string;
  upgrade?: Upgrade;
  secure: {
    read(): Promise<Identity | null>;
    write(value: Identity): Promise<void>;
    clear(): Promise<void>;
  };
  fetch?: typeof fetch;
  onRecovery?: (code: string) => void;
  onSettled?: (slip: Slip) => void;
  onChange?: () => void;
};

class ResponseError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const offline = '网络已断开';
const expired = '请用恢复码登录';

export function createCloudClient(db: SQLiteDatabase, options: Options) {
  const endpoint = options.url.trim().replace(/\/+$/, '');
  const configured = /^https:\/\/[^/?#@\s]+(?:\/[^?#\s]*)?$/.test(endpoint)
    || (!!options.development && /^http:\/\/[^/?#@\s]+(?:\/[^?#\s]*)?$/.test(endpoint));
  const { secure, onChange } = options;
  // Only this signed build's exact pair of HTTPS endpoints and verification keys may share a session.
  const route = options.upgrade;
  const upgrade = route && !options.development && configured && route.targetApi === endpoint && route.sourceApi !== endpoint
    && route.targetKey === options.pinnedKey && /^https:\/\//.test(route.sourceApi)
    && /^[\w-]{43}$/.test(route.sourceKey) && /^[\w-]{43}$/.test(route.targetKey) ? route : null;
  const sendRequest = options.fetch ?? fetch;
  // Serialize authenticated actions so a recovery cannot redirect an in-flight write to a new user.
  let tail = Promise.resolve();
  function run<T>(work: () => Promise<T>) {
    const result = tail.then(work);
    tail = result.then(() => {}, () => {});
    return result;
  }

  async function api<T>(session: Identity | null, path: string, body?: object,
    method = body ? 'POST' : 'GET'): Promise<T> {
    if (!configured) throw new Error('仅限本机使用');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 9000);
    let response: Response;
    let data;
    try {
      response = await sendRequest(endpoint + '/v1/' + path, {
        method, signal: abort.signal, redirect: 'error',
        headers: {
          ...(body && { 'Content-Type': 'application/json' }),
          ...(session && { Authorization: 'Bearer ' + session.token }),
        },
        body: body && JSON.stringify(body),
      });
      data = await response.json();
    } catch {
      throw new Error(offline);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      if (session && response.status === 401) {
        // A migration probe can precede the old account's arrival. It cannot revoke the old session.
        if (session.endpoint !== endpoint) throw new Error('原工号尚未同步，请稍后重试');
        await secure.clear();
        await setSignature(db, session.user_id, null);
        onChange?.();
        throw new Error(expired);
      }
      throw new ResponseError(response.status, data.error || '同步失败');
    }
    return data;
  }

  function matches(value: Identity | null, userId: string): value is Identity {
    return !!value && value.endpoint === endpoint && value.user_id === userId
      && (!options.pinnedKey || value.public_key === options.pinnedKey);
  }

  function previous(value: Identity | null, userId: string): value is Identity {
    return !!upgrade && !!value && value.user_id === userId && value.endpoint === upgrade.sourceApi
      && value.public_key === upgrade.sourceKey && /^[\w-]{43}$/.test(value.token);
  }

  function validProof(session: Identity, signature: string) {
    if (verified(session.user_id, signature, session.public_key)) return true;
    // SQLite can commit a new proof before SecureStore records the new endpoint.
    return !!upgrade && session.endpoint === upgrade.sourceApi
      && verified(session.user_id, signature, upgrade.targetKey);
  }

  async function start(code?: string) {
    const data = code === undefined
      ? await api<Session>(null, 'auth/bootstrap', {})
      : await api<Session>(null, 'auth/recover', { recovery_code: code.trim() });
    const { user_id, public_key, token } = data;
    if (options.pinnedKey && public_key !== options.pinnedKey) throw new Error('验签公钥不匹配');
    const session = { user_id, public_key, token, endpoint };
    // Never persist the recovery code or put a bearer token in SQLite.
    options.onRecovery?.(data.recovery_code);
    await secure.write(session);
    await saveAccount(db, { user_id, code: data.code, nickname: data.nickname, avatar: data.avatar });
    onChange?.();
    return session;
  }

  async function identity() {
    const profile = await readAccount(db);
    if (!profile) return start();
    const session = await secure.read();
    if (upgrade && previous(session, profile.user_id)) {
      const proof = await api<Entitlement>(session, 'entitlements');
      if (!proof.lifetime && profile.signature && validProof(session, profile.signature)) {
        throw new Error('正式编制尚未同步，请稍后重试');
      }
      const next = { ...session, endpoint, public_key: upgrade.targetKey };
      // No new account, recovery code, queue changes or cursor reset. Either write can be retried.
      await updateProof(next, proof);
      await secure.write(next);
      return next;
    }
    if (!matches(session, profile.user_id)) throw new Error(expired);
    return session;
  }

  async function updateProof(session: Identity, data: Partial<Entitlement>) {
    const { user_id, public_key, signature, lifetime } = data;
    if (user_id !== session.user_id || !public_key || typeof lifetime !== 'boolean'
      || (public_key !== session.public_key && (!options.development || options.pinnedKey))
      || (lifetime && !verified(user_id, signature ?? null, public_key))) {
      throw new Error('权益核验失败');
    }
    if (session.public_key !== public_key) {
      session.public_key = public_key;
      await secure.write(session);
    }
    const next = lifetime ? signature! : null;
    if ((await readAccount(db))?.signature !== next) {
      await setSignature(db, user_id, next);
      onChange?.();
    }
    return lifetime;
  }

  async function restore(session: Identity) {
    return updateProof(session, await api<Entitlement>(session, 'entitlements'));
  }

  const billing: BillingProvider = {
    async hasLifetime() {
      const account = await readAccount(db);
      if (!account?.signature) return false;
      const session = await secure.read().catch(() => null);
      return (matches(session, account.user_id) || previous(session, account.user_id))
        && validProof(session, account.signature);
    },
    restore: () => run(async () => await restore(await identity()) ? 'granted' : 'unavailable'),
    redeem: code => run(async () => {
      const session = await identity();
      const data = await api<RedeemResult>(session, 'redeem', { code: code.trim() });
      if (data.status === 'granted' || data.status === 'already_owned') await updateProof(session, data);
      return data.status;
    }),
  };

  async function refreshFriends(session: Identity) {
    const list = await api<Friends>(session, 'friends');
    const previous = await readFriends(db);
    if (JSON.stringify(list) !== JSON.stringify(previous)) {
      await saveFriends(db, session.user_id, list);
      onChange?.();
    }
  }

  async function apply(session: Identity, direction: 'inbox' | 'sync', rows: Approval[], cursor?: number, since?: number) {
    const changed = await applyApprovals(db, session.user_id, rows, direction, cursor, since);
    if (changed.length) onChange?.();
    for (const row of changed) {
      if (row.origin === 'own' && row.sync_state === 'synced') options.onSettled?.(row);
    }
    return changed;
  }

  async function pull(session: Identity, direction: 'inbox' | 'sync', since: number) {
    for (;;) {
      const page = await api<Changes>(session, 'approvals/' + direction + '?since=' + since);
      if (page.approvals.length) await apply(session, direction, page.approvals, page.cursor, since);
      if (!page.more) break;
      if (page.cursor <= since) throw new Error('同步进度异常');
      since = page.cursor;
    }
  }

  async function refresh(session: Identity, full: boolean) {
    const account = await readAccount(db);
    if (!account || account.user_id !== session.user_id) throw new Error(expired);
    let declined = false;
    for (const invitation of await queuedApprovals(db, session.user_id)) {
      if (!await isQueuedApproval(db, session.user_id, invitation.client_slip_id)) continue;
      try {
        const sent = await api<Approval>(session, 'approvals', invitation);
        await apply(session, 'sync', [sent]);
      } catch (error) {
        if (!(error instanceof ResponseError) || ![400, 403, 413].includes(error.status)) throw error;
        await releaseQueuedApproval(db, session.user_id, invitation.client_slip_id);
        declined = true;
        onChange?.();
      }
    }
    await pull(session, 'sync', account.sync_cursor);
    await pull(session, 'inbox', account.inbox_cursor);
    if (full) {
      await refreshFriends(session);
      await restore(session);
    }
    if (declined) throw new Error('未送达，已转回本机');
  }

  function changeFriend(path: string, body?: object, method?: string) {
    return run(async () => {
      const session = await identity();
      await api(session, 'friends/' + path, body, method);
      await refreshFriends(session);
    });
  }

  async function enqueue(source: Draft | string, friend: Friend, photo: string | null) {
    const account = await readAccount(db);
    if (!configured || !account) throw new Error('请先联网');
    const session = await secure.read();
    if (!matches(session, account.user_id) && !previous(session, account.user_id)) throw new Error(expired);
    const slip = typeof source === 'string'
      ? await queueExistingApproval(db, account.user_id, source, friend, photo)
      : await queueApproval(db, account.user_id, source, friend, photo);
    onChange?.();
    return slip;
  }

  return {
    configured,
    billing,
    sync: (full = true) => run(async () => refresh(await identity(), full)),
    lookup: (code: string) => run(async () =>
      api<Lookup>(await identity(), 'users/lookup?code=' + encodeURIComponent(code.trim()))),
    request: (code: string, message: string) => changeFriend('request', { code: code.trim(), message }),
    respond: (id: string, action: 'accept' | 'reject' | 'remove') => action === 'remove'
      ? changeFriend(encodeURIComponent(id), undefined, 'DELETE')
      : changeFriend(encodeURIComponent(id) + '/' + action, {}),
    remark: (id: string, remark: string) => changeFriend(encodeURIComponent(id), { remark }, 'PATCH'),
    rename: (nickname: string) => run(async () => {
      const profile = await api<Profile>(await identity(), 'users/me', { nickname }, 'PATCH');
      await saveAccount(db, profile);
      onChange?.();
    }),
    rotateRecovery: () => run(async () => {
      const value = await api<{ recovery_code: string }>(await identity(), 'auth/rotate-recovery', {});
      options.onRecovery?.(value.recovery_code);
    }),
    recover: (code: string) => run(async () => {
      const session = await start(code);
      // Recovery already rotated the old secret. A dropped refresh must never prompt reuse of that code.
      try {
        await refresh(session, true);
      } catch {
        return false;
      }
      return true;
    }),
    forget: () => run(async () => {
      await clearAccount(db);
      await secure.clear();
      onChange?.();
    }),
    send: (draft: Draft, friend: Friend, photo: string | null) => enqueue(draft, friend, photo),
    sendExisting: (slipId: string, friend: Friend, photo: string | null) => enqueue(slipId, friend, photo),
    decide: (slip: Slip, input: Decision) => run(async () => {
      const session = await identity();
      if (!slip.cloud_id || slip.origin !== 'guest' || slip.cloud_user_id !== session.user_id) {
        throw new Error('来折与工号不符');
      }
      const { decision, comment, seal, angle_deg, decided_ms } = input;
      try {
        const item = await api<Approval>(session, 'approvals/' + encodeURIComponent(slip.cloud_id) + '/decide',
          { decision, comment, seal, angle_deg, decided_ms });
        if (item.cloud_id !== slip.cloud_id || item.sender_id !== slip.friend_id || item.status !== decision) {
          throw new Error('批复与原折不符');
        }
        const [changed] = await apply(session, 'inbox', [item]);
        if (!changed) throw new Error('折子已结案');
        return changed;
      } catch (error) {
        if (error instanceof ResponseError && error.status === 409) await refresh(session, false);
        throw error;
      }
    }),
  };
}

export type CloudClient = ReturnType<typeof createCloudClient>;
