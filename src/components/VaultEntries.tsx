import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import { useRows } from '@/db/context';
import { vaultEntries, type VaultEntry } from '@/db/vaults';
import { usePaper } from '@/theme/theme';
import { radius, size, space, type } from '@/theme/tokens';
import { dateLabel } from './Product';
import { NumberText, Sticker } from './paper';
import { Action, Choices, Copy, styles } from './paper/Controls';
import { money } from './paper/Journal';

const pageSize = 16;
const tilts = [-2.5, 1.5, 2, -3];
const filters = { current: '当前罐', all: '全部' };

export function VaultEntries({ vaultId, all, onFilter, onMove }: {
  vaultId: string;
  all: boolean;
  onFilter: (all: boolean) => void;
  onMove: (entry: VaultEntry) => void;
}) {
  const c = usePaper();
  const [limit, setLimit] = useState(pageSize);
  const filter = all ? null : vaultId;
  const entries = useRows<VaultEntry>(vaultEntries, filter, filter, limit + 1);
  return (
    <View style={[styles.group, local.section]}>
      <View style={[styles.wrap, local.header]}>
        <Copy role="section">驳回入账</Copy>
        <Choices
          compact
          options={filters}
          value={all ? 'all' : 'current'}
          onChange={value => onFilter(value === 'all')}
        />
      </View>
      {!entries.length && <Copy muted>暂无入账</Copy>}
      <View style={local.grid}>
        {entries.slice(0, limit).map((item, index) => {
          const amount = money(item.price_fen);
          const day = dateLabel(item.decided_ms).split(' ')[0];
          return (
            <Sticker key={item.id} tilt={tilts[index % tilts.length]} style={local.sticker}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${item.title}，入账 ${amount}，${day}`}
                accessibilityHint="查看红头批复单"
                onPress={() => router.push({ pathname: '/chamber', params: { id: item.id } })}
                style={({ pressed }) => [local.body, pressed && styles.press]}
              >
                <Text numberOfLines={1} style={[type.row, { color: c.ink }]}>{item.title}</Text>
                <NumberText style={{ color: c.green }}>＋{amount}</NumberText>
                <Text numberOfLines={1} adjustsFontSizeToFit style={[type.label, type.tabular, { color: c.secondary }]}>
                  {day}{item.archived_ms !== null && ' · 已归档'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`改记心愿罐，${item.title}，当前归属${item.vault_name}`}
                onPress={() => onMove(item)}
                style={({ pressed }) => [local.move, pressed && styles.press]}
              >
                <View style={[styles.line, local.pill, { backgroundColor: c.sheet, borderColor: c.hairline }]}>
                  <Text numberOfLines={1} ellipsizeMode="tail" style={[type.label, { flex: 1, color: c.warmInk }]}>
                    {item.vault_name}
                  </Text>
                  <ChevronDown size={space.pad} color={c.secondary} strokeWidth={size.stroke} />
                </View>
              </Pressable>
            </Sticker>
          );
        })}
      </View>
      {entries.length > limit && <Action label="再翻一页" onPress={() => setLimit(limit + pageSize)} />}
    </View>
  );
}

const local = StyleSheet.create({
  section: { marginTop: space.inset },
  header: { alignItems: 'center', justifyContent: 'space-between' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.side },
  sticker: { width: '47.5%', marginHorizontal: 0, padding: 0 },
  body: { flexGrow: 1, minHeight: size.touch, gap: space.xs, paddingHorizontal: space.head, paddingTop: space.head },
  move: { minHeight: size.touch, justifyContent: 'center', paddingHorizontal: space.inset, paddingVertical: space.sm },
  pill: {
    gap: space.xs, paddingVertical: space.xs, paddingHorizontal: space.inset,
    borderRadius: radius.pill, borderWidth: size.line,
  },
});
