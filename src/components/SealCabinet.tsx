import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Check from 'lucide-react-native/icons/check';
import LockKeyhole from 'lucide-react-native/icons/lock-keyhole';
import { useLedger } from '@/db/context';
import { canUseSeal, sealSeries, type SealKey } from '@/db/types';
import { usePaper } from '@/theme/theme';
import { radius, size, space, type } from '@/theme/tokens';
import { Membership } from './Membership';
import { Seal, sealNames, type Decision } from './motion/Seal';
import { CapsuleButton } from './paper';
import { Choices, Copy, Dialog, Notice, styles } from './paper/Controls';

const inks: Record<Decision, string> = { vetoed: '驳回（朱砂）', approved: '准奏（墨绿）' };

type Props = {
  scope: 'default' | 'slip';
  value: SealKey;
  onSelect: (key: SealKey) => void;
  onClose: () => void;
  busy?: boolean;
  message?: string;
};

export function SealCabinet({ scope, value, onSelect, onClose, busy = false, message = '' }: Props) {
  const { lifetime } = useLedger();
  const [draft, setDraft] = useState(value);
  const [ink, setInk] = useState<Decision>('vetoed');
  const [membership, setMembership] = useState(false);
  const c = usePaper();
  const { height, width, fontScale } = useWindowDimensions();
  const room = Math.min(width, size.content) - 2 * (space.side + size.line);
  const preview = Math.floor(Math.min(200, room * 0.53, height * 0.25));
  const series = sealSeries.find(group => group.keys.some(key => key === draft));
  const unlocked = canUseSeal(draft, lifetime);
  const status = draft === value ? (scope === 'default' ? '当前默认' : '本折用章') : unlocked ? '' : '试赏';

  if (membership) return <Membership onClose={() => setMembership(false)} onManage={onClose} />;

  return (
    <Dialog
      title="印章陈列柜"
      onClose={() => { if (!busy) onClose(); }}
      header={
        <View style={[local.preview, { borderBottomColor: c.hairline }]}>
          <Seal decision={ink} seal={draft} size={preview} angle={-5} />
          <View style={local.details} accessibilityLiveRegion="polite">
            <Copy role="label" muted>{[series?.name, status].filter(Boolean).join(' · ')}</Copy>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[type.title, { color: c.ink }]}>
              {sealNames[draft]}
            </Text>
            <Choices compact stacked value={ink} options={inks} onChange={setInk} />
          </View>
        </View>
      }
      footer={
        <View style={[local.actions, { borderTopColor: c.hairline }]}>
          <Notice message={message} />
          <CapsuleButton
            label={unlocked ? '确认使用' : '开通正式编制'}
            disabled={busy}
            onPress={() => unlocked ? onSelect(draft) : setMembership(true)}
          />
        </View>
      }
    >
      {sealSeries.map(({ name, keys }) => {
        const columns = keys.length === 4
          ? (room >= 4 * 74 * fontScale ? 4 : 2)
          : (room >= 3 * 86 * fontScale ? 3 : 2);
        const diameter = Math.min(size.plate, Math.floor(room / columns) - space.inset);
        return (
          <View key={name}>
            <View style={local.heading}>
              <Copy role="row">{name}</Copy>
              <View style={{ flex: 1, height: size.line, backgroundColor: c.hairline }} />
              <Copy role="label" muted>{keys.length} 枚</Copy>
            </View>
            <View style={local.grid}>
              {keys.map((key, index) => {
                const locked = !canUseSeal(key, lifetime);
                const selected = key === draft;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityLabel={[sealNames[key], inks[ink], locked && '正式编制'].filter(Boolean).join('，')}
                    accessibilityHint="在上方放大预览"
                    accessibilityState={{ selected, disabled: busy }}
                    disabled={busy}
                    onPress={() => setDraft(key)}
                    style={({ pressed }) => [
                      local.cell, { width: (100 / columns) + '%' }, pressed && styles.press,
                    ]}
                  >
                    <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
                      <Seal thumbnail decision={ink} seal={key} angle={index % 2 ? 3 : -4} size={diameter} />
                      {selected && (
                        <View style={[local.tick, { backgroundColor: c.butter }]}>
                          <Check color={c.sketchInk} size={space.head} strokeWidth={2.5} />
                        </View>
                      )}
                    </View>
                    <View style={local.label}>
                      {locked && <LockKeyhole color={c.secondary} size={space.gap} strokeWidth={size.stroke} />}
                      <Copy role="caption" style={selected && type.active}>{sealNames[key]}</Copy>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </Dialog>
  );
}

const local = StyleSheet.create({
  preview: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly',
    paddingVertical: space.sm, borderBottomWidth: size.line,
  },
  details: { width: '44%', alignItems: 'center', gap: space.xs },
  heading: {
    flexDirection: 'row', alignItems: 'center', gap: space.inset,
    paddingVertical: space.sm, paddingRight: space.sm,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  cell: { alignItems: 'center', paddingVertical: space.sm, gap: space.xs },
  label: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  tick: {
    position: 'absolute', top: -space.xs, right: -space.xs, alignItems: 'center', justifyContent: 'center',
    width: size.icon, height: size.icon, borderRadius: radius.pill,
  },
  actions: { paddingTop: space.gap, borderTopWidth: size.line },
});
