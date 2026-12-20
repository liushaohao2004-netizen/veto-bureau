import { useState } from 'react';
import { Keyboard, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import UsersRound from 'lucide-react-native/icons/users-round';
import ClipboardCopy from 'lucide-react-native/icons/clipboard-copy';
import { useCloud } from '@/cloud/context';
import { tcbPreview } from '@/cloud/preview';
import type { Friend, Lookup } from '@/cloud/contracts';
import { useRows } from '@/db/context';
import { ApprovalList, type ApprovalRow } from '@/components/ApprovalList';
import { FriendBadge } from '@/components/FriendBadge';
import { CapsuleButton, NumberText, Paper, Sheet, Squiggle } from '@/components/paper';
import { Heading } from '@/components/paper/Journal';
import { Action, Close, Copy, Dialog, Field, MenuRow, Notice, styles, useJob } from '@/components/paper/Controls';
import { usePaper } from '@/theme/theme';
import { size, space, type } from '@/theme/tokens';

function Person({ person, remark }: { person: Lookup; remark?: string }) {
  return (
    <View style={[styles.line, { flexGrow: 1, flexShrink: 1, gap: space.gap }]}>
      <FriendBadge person={person} />
      <View style={{ flex: 1 }}>
        <Copy role="row">{remark || person.nickname}</Copy>
        <Copy role="caption" muted>{remark ? person.nickname + ' · ' : ''}{person.code}</Copy>
      </View>
    </View>
  );
}

function AddFriend() {
  const { profile, lookup, request } = useCloud();
  const [code, setCode] = useState('');
  const [found, setFound] = useState<Lookup>();
  const [greeting, setGreeting] = useState('');
  const { busy, run, message, setMessage } = useJob();
  const dismiss = () => {
    if (busy) return;
    setFound(undefined);
    setGreeting('');
    setMessage('');
  };
  const search = () => run(async () => {
    Keyboard.dismiss();
    if (!/^DS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/.test(code)) {
      throw new Error('工号格式有误');
    }
    if (code === profile?.code) throw new Error('不能添加自己');
    setFound(await lookup(code));
  });
  return (
    <View style={styles.group}>
      <View style={[styles.line, { alignItems: 'flex-end' }]}>
        <View style={{ flex: 1 }}>
          <Field
            label="添加搭子"
            placeholder="工号或名片"
            value={code}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!busy}
            returnKeyType="search"
            onSubmitEditing={search}
            onChangeText={text => {
              setMessage('');
              const input = text.trim().toUpperCase();
              const card = input.match(/^剁手审批局 · (DS-[A-Z0-9]{6}) · /);
              setCode(card?.[1] ?? input.replace(/^DS([A-Z0-9])/, 'DS-$1'));
            }}
          />
        </View>
        <Action label="查找" disabled={busy || !code} onPress={search} underline />
      </View>
      {!found && <Notice message={message} />}
      {found && (
        <Dialog title="添加好友" onClose={dismiss}>
          <Person person={found} />
          <Field
            label="验证语 · 选填"
            placeholder="最多 20 字"
            value={greeting}
            maxLength={20}
            onChangeText={setGreeting}
          />
          <Notice message={message} />
          <CapsuleButton
            label="发送申请"
            disabled={busy}
            onPress={() => run(async () => {
              await request(code, greeting.trim());
              setFound(undefined);
              setCode('');
              setGreeting('');
              setMessage('申请已发送');
            })}
          />
        </Dialog>
      )}
    </View>
  );
}

function FriendRow({ friend }: { friend: Friend }) {
  const c = usePaper();
  const { remark, respond } = useCloud();
  const [draft, setDraft] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const { run, message, busy, setMessage } = useJob();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="修改备注或解除好友关系"
        style={({ pressed }) => [list.row, { borderBottomColor: c.hairline }, pressed && styles.press]}
        onPress={() => {
          setRemoving(false);
          setMessage('');
          setDraft(friend.remark);
        }}
      >
        <Person person={friend} remark={friend.remark} />
        <Copy role="aside" muted>管理</Copy>
      </Pressable>
      {draft !== undefined && (
        <Dialog title={removing ? '解除好友关系？' : '搭子备注'} onClose={() => {
          if (!busy) setDraft(undefined);
        }}>
          <Person person={friend} />
          {!removing && (
            <Field
              label="私密备注"
              value={draft}
              placeholder="最多 20 字"
              maxLength={20}
              onChangeText={setDraft}
            />
          )}
          <Notice message={message} />
          <CapsuleButton
            label={removing ? '确认解除' : '保存备注'}
            disabled={busy}
            onPress={() => run(async () => {
              if (removing) await respond(friend.id, 'remove');
              else await remark(friend.id, draft.trim());
              setDraft(undefined);
            })}
          />
          <Action
            label={removing ? '取消' : '解除好友'}
            disabled={busy}
            onPress={() => {
              setMessage('');
              setRemoving(!removing);
            }}
          />
        </Dialog>
      )}
    </>
  );
}

function Inbox({ userId }: { userId: string }) {
  const [show, setShow] = useState<'pending' | 'done'>();
  const rows = useRows<ApprovalRow>(
    `SELECT id,title,friend_name,status,read_ms FROM slips
     WHERE cloud_user_id=? AND origin='guest' ORDER BY coalesce(decided_ms,created_ms) DESC, id`,
    userId,
  );
  const pending = rows.filter(row => row.status === 'pending');
  const done = rows.filter(row => row.status !== 'pending');
  if (!rows.length) return null;
  return (
    <View style={styles.group}>
      <Copy role="section">好友来折</Copy>
      {!!pending.length && <MenuRow label="待我审批" value={pending.length + ' 张'} onPress={() => setShow('pending')} />}
      {!!done.length && <MenuRow label="我批过的" value={done.length + ' 张'} onPress={() => setShow('done')} />}
      {show && (
        <ApprovalList
          rows={show === 'pending' ? pending : done}
          title={show === 'pending' ? '待我审批' : '我批过的'}
          onClose={() => setShow(undefined)}
        />
      )}
    </View>
  );
}

function AccountTools() {
  const { profile, recover, rotateRecovery } = useCloud();
  const [panel, setPanel] = useState<'rotate' | 'recover'>();
  const [secret, setSecret] = useState('');
  const { busy, message, run, setMessage } = useJob();
  const rotate = panel === 'rotate';
  return (
    <View style={styles.group}>
      <Copy role="section">换机恢复码</Copy>
      {profile && <MenuRow label="重签恢复码" onPress={() => setPanel('rotate')} />}
      <MenuRow label="找回工号" onPress={() => setPanel('recover')} />
      {panel && (
        <Dialog
          title={rotate ? '签发新恢复码？' : '找回原工号'}
          onClose={() => {
            if (busy) return;
            setSecret('');
            setMessage('');
            setPanel(undefined);
          }}
        >
          {rotate ? (
            <Copy>重签后旧码立即失效。</Copy>
          ) : (
            <>
              <Copy>原设备将退出，旧恢复码失效。</Copy>
              <Field
                label={tcbPreview ? '仅输入测试工号恢复码' : '原账号恢复码'}
                placeholder="四组六码"
                value={secret}
                autoCorrect={false}
                autoComplete="off"
                autoCapitalize="characters"
                secureTextEntry
                editable={!busy}
                onChangeText={setSecret}
              />
            </>
          )}
          <Notice message={message} />
          <CapsuleButton
            label={rotate ? '确认重签' : '确认找回'}
            disabled={busy || (!rotate && !secret.trim())}
            onPress={() => run(async () => {
              if (rotate) await rotateRecovery();
              else await recover(secret.trim().toUpperCase());
              setSecret('');
              setPanel(undefined);
            })}
          />
        </Dialog>
      )}
    </View>
  );
}

export default function Friends() {
  const c = usePaper();
  const cloud = useCloud();
  const { friends, incoming, outgoing, rename, respond, configured, retry, syncing, error } = cloud;
  const profile = configured ? cloud.profile : null;
  const { busy, run, message, setMessage } = useJob();
  const [nickname, setNickname] = useState<string>();
  return (
    <Paper modal refreshControl={configured ? (
      <RefreshControl refreshing={syncing} onRefresh={() => run(retry)} tintColor={c.ink} colors={[c.sketchInk]} />
    ) : undefined}>
      <Heading
        title="我的局内搭子"
        icon={UsersRound}
        action={<Close onClose={() => router.canGoBack() ? router.back() : router.replace('/')} />}
      />
      {profile ? (
        <Sheet style={{ paddingHorizontal: space.side, gap: space.xs }}>
          <View style={styles.line}>
            <FriendBadge person={profile} />
            <View style={{ flex: 1 }}>
              <Text style={[type.row, { color: c.ink }]} numberOfLines={1}>{profile.nickname}</Text>
              <Copy role="caption" muted>我的局内工号</Copy>
            </View>
            <Action label="改昵称" disabled={busy} onPress={() => {
              setMessage('');
              setNickname(profile.nickname);
            }} />
          </View>
          <View style={[styles.wrap, { justifyContent: 'space-between' }]}>
            <View style={{ maxWidth: '100%' }}>
              <NumberText style={type.detail}>{profile.code}</NumberText>
              <Squiggle width={size.plate} />
            </View>
            <Action
              label="复制名片"
              icon={<ClipboardCopy color={c.ink} size={size.icon} strokeWidth={size.stroke} />}
              disabled={busy}
              onPress={() => run(async () => {
                if (!await Clipboard.setStringAsync('剁手审批局 · ' + profile.code + ' · ' + profile.nickname)) {
                  throw new Error('名片复制失败');
                }
                setMessage('名片已复制');
              })}
            />
          </View>
          {nickname !== undefined && (
            <Dialog title="修改昵称" onClose={() => {
              if (!busy) {
                setMessage('');
                setNickname(undefined);
              }
            }}>
              <Field label="昵称 · 最多 16 字" value={nickname} onChangeText={setNickname} maxLength={16} />
              <Notice message={message} />
              <CapsuleButton
                label="保存昵称"
                disabled={busy || !nickname.trim()}
                onPress={() => run(async () => {
                  await rename(nickname.trim());
                  setNickname(undefined);
                })}
              />
            </Dialog>
          )}
        </Sheet>
      ) : (
        <View style={styles.inset}>
          <Copy role="section">{configured ? '尚未领号' : '本机模式'}</Copy>
        </View>
      )}
      <View style={styles.inset}>
        {nickname === undefined && <Notice message={message || error} />}
        {configured && (!profile || !!error) && (
          <Action
            label={syncing ? '正在同步…' : '重试同步'}
            disabled={busy || syncing}
            onPress={() => run(retry)}
            underline
          />
        )}
      </View>
      {profile && <AddFriend key={'search-' + profile.user_id} />}
      {profile && incoming.length > 0 && (
        <View style={styles.group}>
          <Copy role="section">收到的申请 · {incoming.length}</Copy>
          {incoming.map(person => (
            <View key={person.id} style={[list.application, { borderBottomColor: c.hairline }]}>
              <Person person={person} />
              {!!person.message && <Copy>「{person.message}」</Copy>}
              <View style={[styles.line, { justifyContent: 'space-around' }]}>
                <Action label="拒绝" disabled={busy} onPress={() => run(() => respond(person.id, 'reject'))} />
                <Action label="同意" disabled={busy} underline onPress={() => run(() => respond(person.id, 'accept'))} />
              </View>
            </View>
          ))}
        </View>
      )}
      {profile && <Inbox key={'inbox-' + profile.user_id} userId={profile.user_id} />}
      {profile && (
        <View style={styles.group}>
          <Copy role="section">我的搭子 · {friends.length}</Copy>
          {friends.map(person => <FriendRow key={person.id} friend={person} />)}
          {!friends.length && <Copy muted>暂无搭子</Copy>}
          {outgoing.map(person => (
            <View key={person.id} style={[list.row, { borderBottomColor: c.hairline }]}>
              <Person person={person} />
              <Copy role="aside" muted>等待通过</Copy>
            </View>
          ))}
        </View>
      )}
      {configured && <AccountTools />}
    </Paper>
  );
}

const list = StyleSheet.create({
  row: {
    ...styles.line,
    minHeight: size.row,
    paddingVertical: space.sm,
    borderBottomWidth: size.line,
  },
  application: { gap: space.sm, paddingTop: space.inset, borderBottomWidth: size.line },
});
