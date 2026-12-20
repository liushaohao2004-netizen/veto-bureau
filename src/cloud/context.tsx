import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useSQLiteContext } from 'expo-sqlite';
import { readAccount, readFriends } from '@/db/cloud';
import type { Slip } from '@/db/types';
import { CapsuleButton } from '@/components/paper';
import { Copy, Dialog, styles, userError } from '@/components/paper/Controls';
import { money } from '@/components/paper/Journal';
import { Seal } from '@/components/motion/Seal';
import { usePaper } from '@/theme/theme';
import { type } from '@/theme/tokens';
import { createCloudClient } from './client';
import { connection, createPoller, storage, tcbPreview } from './preview';
import { sourceApi, sourceKey, targetApi, targetKey } from './release';
import type { Friends, Profile } from './contracts';

const { credential } = storage;
const endpoint = process.env.EXPO_PUBLIC_API_URL ?? (__DEV__ ? 'http://127.0.0.1:8787' : '');
const pinnedKey = process.env.EXPO_PUBLIC_ENTITLEMENT_KEY;
const tcbRelease = !__DEV__ && !tcbPreview && endpoint.trim().replace(/\/+$/, '') === targetApi && pinnedKey === targetKey;

export function useCloudSession(ready: boolean) {
  const db = useSQLiteContext();
  const [revision, update] = useState(0);
  const [cache, setCache] = useState<Friends & { profile: Profile | null }>({
    profile: null, friends: [], incoming: [], outgoing: [],
  });
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [recovery, setRecovery] = useState('');
  const [receipts, setReceipts] = useState<Slip[]>([]);
  const client = useMemo(() => createCloudClient(db, {
    ...connection(endpoint, pinnedKey, __DEV__),
    upgrade: tcbRelease ? { sourceApi, sourceKey, targetApi, targetKey } : undefined,
    secure: {
      async read() {
        const value = await SecureStore.getItemAsync(credential);
        return value ? JSON.parse(value) : null;
      },
      write: value => SecureStore.setItemAsync(credential, JSON.stringify(value), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      }),
      clear: () => SecureStore.deleteItemAsync(credential),
    },
    onChange: () => update(n => n + 1),
    onRecovery: code => {
      setReceipts([]);
      setRecovery(code);
    },
    onSettled: row => setReceipts(queue => [...queue, row]),
  }), [db]);

  useEffect(() => {
    let active = true;
    Promise.all([readAccount(db), readFriends(db)]).then(([row, list]) => {
      const profile = row && { user_id: row.user_id, code: row.code, nickname: row.nickname, avatar: row.avatar };
      if (active) setCache({ profile, ...list });
    }).catch(() => setError('暂时读不到本机好友记录。'));
    return () => { active = false; };
  }, [db, revision]);

  const pending = useRef(0);
  const poller = useMemo(() => createPoller(db, tcbRelease), [db]);
  const sync = useCallback(async (mode: 'full' | 'approvals' | 'poll', manual = false) => {
    pending.current++;
    if (manual) setSyncing(true);
    try {
      const action = mode === 'poll' ? await poller.next() : mode;
      if (!action || (mode === 'poll' && AppState.currentState === 'background')) return;
      if (mode !== 'poll') poller.start();
      await client.sync(action === 'full');
      setError('');
    } catch (cause) {
      setError(userError(cause));
    } finally {
      pending.current--;
      if (manual) setSyncing(false);
    }
  }, [client, poller]);

  useEffect(() => {
    if (!ready || !client.configured) return;
    let active = AppState.currentState !== 'background';
    if (active) void sync('full');
    const listener = AppState.addEventListener('change', state => {
      active = state === 'active';
      if (active && !pending.current) void sync('full');
    });
    const timer = setInterval(() => {
      if (active && !pending.current) void sync('poll');
    }, 5000);
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [client, ready, sync]);

  const cloud = {
    ...client, ...cache, error, syncing,
    retry: () => sync('full', true),
    async send(...args: Parameters<typeof client.send>) {
      const slip = await client.send(...args);
      void sync('approvals');
      return slip;
    },
    async sendExisting(...args: Parameters<typeof client.sendExisting>) {
      const slip = await client.sendExisting(...args);
      void sync('approvals');
      return slip;
    },
    async recover(code: string) {
      const synced = await client.recover(code);
      setError(synced ? '' : '工号已找回，待同步');
    },
    async forget() {
      await client.forget();
      setRecovery('');
      setReceipts([]);
      setError('');
    },
  };

  return {
    cloud, revision,
    notices: {
      recovery, slip: receipts[0],
      dismiss: () => recovery ? setRecovery('') : setReceipts(queue => queue.slice(1)),
    },
  };
}

export const CloudContext = createContext<ReturnType<typeof useCloudSession>['cloud'] | null>(null);
export function useCloud() {
  const context = useContext(CloudContext);
  if (!context) throw new Error('尚未打开局内工号');
  return context;
}

export function CloudNotice({ recovery, slip, dismiss }: ReturnType<typeof useCloudSession>['notices']) {
  const c = usePaper();
  if (recovery) {
    return (
      <Dialog title="换机恢复码" onClose={dismiss}>
        <Text selectable style={[type.figure, { color: c.ink, textAlign: 'center' }]}>{recovery}</Text>
        <Copy role="aside" muted>仅显示一次，请妥善保存。</Copy>
        <CapsuleButton label="已妥善保存" onPress={dismiss} />
      </Dialog>
    );
  }
  if (!slip || (slip.status !== 'vetoed' && slip.status !== 'approved')) return null;
  return (
    <Dialog title="好友批复已到" onClose={dismiss}>
      <View style={styles.line}>
        <View style={{ flex: 1 }}>
          <Copy role="section">{slip.title}</Copy>
          <Copy>{slip.friend_name} · {slip.status === 'vetoed' ? '驳回' : '准奏'}</Copy>
        </View>
        <Seal decision={slip.status} seal={slip.seal ?? undefined} angle={slip.angle_deg ?? 0} />
      </View>
      {!!slip.comment && <Copy role="note">「{slip.comment}」</Copy>}
      {slip.status === 'vetoed' && <Copy role="row">已入罐 · {money(slip.price_fen)}</Copy>}
      <CapsuleButton label="看批复单" onPress={() => {
        dismiss();
        router.navigate({ pathname: '/chamber', params: { id: slip.id } });
      }} />
    </Dialog>
  );
}
