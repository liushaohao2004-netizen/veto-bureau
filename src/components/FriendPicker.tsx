import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useCloud } from '@/cloud/context';
import type { Friend } from '@/cloud/contracts';
import type { Slip } from '@/db/types';
import { approvalPhoto, photoUri } from '@/photos';
import { usePaper } from '@/theme/theme';
import { radius, size, space, type } from '@/theme/tokens';
import { FriendBadge } from './FriendBadge';
import { CapsuleButton } from './paper';
import { Action, Copy, Dialog, MenuRow, Notice, styles, useJob } from './paper/Controls';

type PickerProps = {
  photo: string | null;
  busy: boolean;
  disabled?: boolean;
  onLeave?: () => void;
  onSend: (friend: Friend, attach: boolean) => void;
};

export function FriendPicker({ photo, busy, disabled, onLeave, onSend }: PickerProps) {
  const { profile, friends, configured, error, retry, syncing } = useCloud();
  const c = usePaper();
  // Consent belongs to one account, recipient and picture. Changing any of them resets it.
  const [target, setTarget] = useState<{ owner: string; id: string; attachment: string | null }>();
  const selected = target && target.owner === profile?.user_id
    ? friends.find(friend => friend.id === target.id)
    : undefined;
  const attach = !!selected && !!photo && target?.attachment === photo;
  function addFriend() {
    onLeave?.();
    router.push('/friends');
  }
  return (
    <View style={{ gap: space.sm }}>
      {configured && profile && friends.length ? (
        <>
          <View style={[styles.line, { justifyContent: 'space-between' }]}>
            <Copy role="label" muted>我的搭子</Copy>
            <Action label="加好友" onPress={addFriend} disabled={busy} />
          </View>
          <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm }}>
            {friends.map(person => {
              const chosen = person.id === selected?.id;
              const name = person.remark || person.nickname;
              return (
                <Pressable
                  key={person.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: chosen }}
                  accessibilityLabel={name + '，' + person.code}
                  disabled={busy}
                  onPress={() => setTarget({ owner: profile.user_id, id: person.id, attachment: null })}
                  style={({ pressed }) => [
                    styles.line,
                    {
                      padding: space.inset,
                      backgroundColor: chosen ? c.butter : c.sheet,
                      borderRadius: radius.note,
                      borderWidth: size.line,
                      borderColor: chosen ? c.sketchInk : c.hairline,
                    },
                    pressed && styles.press,
                  ]}
                >
                  <FriendBadge person={person} />
                  <View style={{ maxWidth: size.detailPlate }}>
                    <Text numberOfLines={1} style={[type.row, { color: chosen ? c.sketchInk : c.ink }]}>
                      {name}
                    </Text>
                    <Copy role="caption" style={{ color: chosen ? c.sketchInk : c.secondary }}>{person.code}</Copy>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
          {photo && (
            <MenuRow
              label="附上配图"
              toggle={attach}
              disabled={busy || !selected}
              onPress={() => { if (target) setTarget({ ...target, attachment: attach ? null : photo }); }}
            />
          )}
          <CapsuleButton
            label={busy ? '正在递交' : '发给好友'}
            disabled={busy || disabled || !selected}
            onPress={() => { if (selected) onSend(selected, attach); }}
          />
        </>
      ) : (
        <MenuRow label="去加好友" value={configured ? undefined : '本机模式'} onPress={addFriend} disabled={busy} />
      )}
      {configured && !!error && (
        <View style={[styles.wrap, { justifyContent: 'space-between' }]}>
          <Copy role="aside" muted>{error}</Copy>
          <Action label="重试同步" disabled={busy || syncing} onPress={retry} />
        </View>
      )}
    </View>
  );
}

export function FriendApprovalDialog({ slip, onClose, onSent }: {
  slip: Slip;
  onClose: () => void;
  onSent: (queued: Slip) => void;
}) {
  const { sendExisting } = useCloud();
  const { run, busy, message } = useJob();
  const photo = photoUri(slip.image_path);
  return (
    <Dialog title="请好友帮批" onClose={() => { if (!busy) onClose(); }}>
      <FriendPicker
        photo={photo}
        busy={busy}
        onLeave={onClose}
        onSend={(friend, attach) => run(async () => {
          const shared = attach && photo ? await approvalPhoto(photo) : null;
          onSent(await sendExisting(slip.id, friend, shared));
        })}
      />
      <Notice message={message} />
    </Dialog>
  );
}
