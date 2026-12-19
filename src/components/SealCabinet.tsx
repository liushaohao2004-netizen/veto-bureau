import { useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import Check from 'lucide-react-native/icons/check';
import LockKeyhole from 'lucide-react-native/icons/lock-keyhole';
import { useLedger } from '@/db/context';
import { seals, type SealKey } from '@/db/types';
import { usePaper } from '@/theme/theme';
import { size, space } from '@/theme/tokens';
import { Membership } from './Membership';
import { Seal, sealNames, type Decision } from './motion/Seal';
import { Choices, Copy, Dialog, Notice, styles } from './paper/Controls';
import { StampSketch } from './paper/Sketch';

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
  const [ink, setInk] = useState<Decision>('vetoed');
  const [membership, setMembership] = useState(false);
  const c = usePaper();
  const { height, width } = useWindowDimensions();
  const diameter = Math.min(108, Math.max(76, Math.floor(height / 9)), Math.floor(width * 0.3));
  const isDefault = scope === 'default';

  if (membership) return <Membership onClose={() => setMembership(false)} />;

  return (
    <Dialog title="印章陈列柜" onClose={() => { if (!busy) onClose(); }}>
      <View style={local.inks}>
        <Choices compact value={ink} options={inks} onChange={setInk} />
      </View>
      <Notice message={message} />
      <View style={local.grid}>
        {seals.map((key, index) => {
          const locked = !lifetime && key !== 'standard';
          const selected = key === value;
          const status = selected ? (isDefault ? '当前默认' : '当前用章') : locked ? '正式编制' : '';
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={[sealNames[key], inks[ink], status].filter(Boolean).join('，')}
              accessibilityHint={locked ? '查看终身正式编制' : isDefault ? '设为默认印章' : '只用于本张折子'}
              accessibilityState={{ selected, disabled: busy }}
              disabled={busy}
              onPress={() => locked ? setMembership(true) : onSelect(key)}
              style={({ pressed }) => [
                local.cell, { borderTopColor: c.hairline }, pressed && styles.press,
              ]}
            >
              <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
                <Seal decision={ink} seal={key} angle={index % 2 ? 3 : -4} size={diameter} />
              </View>
              <View style={local.status}>
                {selected && lifetime && <Check color={c.ink} size={size.icon} strokeWidth={size.stroke} />}
                <Copy role="row">{sealNames[key]}</Copy>
              </View>
              {!lifetime && (
                <View style={local.status}>
                  {selected
                    ? <Check color={c.ink} size={space.head} strokeWidth={size.stroke} />
                    : <LockKeyhole color={c.secondary} size={space.gap} strokeWidth={size.stroke} />}
                  <Copy role="label" muted={!selected}>{status}</Copy>
                </View>
              )}
            </Pressable>
          );
        })}
        <View style={[local.cell, { borderTopColor: c.hairline }]}>
          <StampSketch width={diameter} />
          <Copy role="caption" muted style={local.note}>
            {isDefault ? '点选设为默认印章' : '换章只对本折生效'}
          </Copy>
        </View>
      </View>
    </Dialog>
  );
}

const local = StyleSheet.create({
  inks: { alignItems: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: {
    width: '50%', alignItems: 'center', justifyContent: 'center',
    borderTopWidth: size.line, paddingVertical: space.inset, gap: space.xs,
  },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  note: { textAlign: 'center' },
});
