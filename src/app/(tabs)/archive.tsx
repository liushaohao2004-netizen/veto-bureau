import { memo, useLayoutEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { G, Path, Rect } from 'react-native-svg';
import Archive from 'lucide-react-native/icons/archive';
import { router, useLocalSearchParams } from 'expo-router';
import { NumberText, Squiggle } from '@/components/paper';
import { Copy, styles as controls } from '@/components/paper/Controls';
import { Heading, money } from '@/components/paper/Journal';
import { ProductPlate, dateLabel } from '@/components/Product';
import { useRows, useSummary } from '@/db/context';
import {
  archiveRows,
  impulseBuckets,
  summarizeImpulse,
  type ArchiveSlip,
  type Bucket,
} from '@/db/archive';
import { usePaper } from '@/theme/theme';
import { size, space, type } from '@/theme/tokens';

const filters = { all: '全部', vetoed: '已驳回', approved: '已准奏', cooling: '冷静柜中' };
type Filter = keyof typeof filters;
const empty: Record<Filter, string> = {
  all: '暂无档案',
  vetoed: '暂无驳回',
  approved: '暂无准奏',
  cooling: '冷静柜空着',
};

function FilterBar({ value, select }: { value: Filter; select: (next: Filter) => void }) {
  const c = usePaper();
  return (
    <View style={[styles.filters, { borderBottomColor: c.hairline }]}>
      {(Object.keys(filters) as Filter[]).map((key) => {
        const selected = value === key;
        const label = filters[key];
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => select(key)}
            style={({ pressed }) => [controls.action, { flex: label.length }, pressed && controls.press]}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              maxFontSizeMultiplier={1.3}
              style={[selected ? type.row : type.body, { color: selected ? c.ink : c.secondary }]}
            >
              {label}
            </Text>
            <View style={styles.mark}>
              {selected && <Squiggle width={label.length * type.body.fontSize} />}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function ImpulseTimes() {
  const c = usePaper();
  const buckets = useRows<Bucket>(impulseBuckets);
  const { peak, total, counts } = summarizeImpulse(buckets);
  if (!peak) return null;
  return (
    <View style={styles.insight}>
      <View style={styles.chartLine}>
        <View style={styles.period}>
          <Copy role="label" muted>
            {peak.tied ? '并列高发时段' : '冲动高发时段'}
          </Copy>
          <NumberText>{peak.period}</NumberText>
        </View>
        <View style={styles.chart}>
          <Svg width="100%" height={40} viewBox="0 0 168 42" preserveAspectRatio="none" accessible={false}>
            <Path d="M0 39H168" stroke={c.hairline} strokeWidth={size.line} />
            {counts.map((n, i) => {
              const height = n ? Math.max(4, (n / peak.count) * 36) : 3;
              return (
                <G key={i} transform={`translate(${i * 14 + 2}, ${39 - height})`}>
                  {n === peak.count && <Rect x={3} y={2} width={8} height={height} rx={4} fill={c.butter} />}
                  <Rect width={8} height={height} rx={4} fill={n ? c.ink : c.hairline} />
                </G>
              );
            })}
          </Svg>
          <View style={styles.axis} importantForAccessibility="no-hide-descendants">
            {['23', '03', '07', '11', '15', '19'].map((label) => (
              <Text
                key={label}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.15}
                style={[type.micro, { flex: 1, color: c.secondary }]}
              >
                {label}
              </Text>
            ))}
          </View>
        </View>
      </View>
      <Copy role="caption" muted style={type.tabular}>
        {peak.count} / {total} 张 · 占比 {peak.percent}%
      </Copy>
    </View>
  );
}

function EmptyArchive({ filter }: { filter: Filter }) {
  const c = usePaper();
  const folder = 'M41 95L32 43Q31 38 37 38L70 37L79 46L144 44Q149 44 148 50L144 95Z';
  const cover = 'M41 95L52 61Q53 57 59 57L162 55Q166 55 164 61L149 96Q148 99 143 99L46 99Q40 99 41 95Z';
  return (
    <View style={styles.empty}>
      <Svg width={184} height={116} viewBox="0 0 200 126" accessible={false}>
        <G fill="none" stroke={c.ink} strokeWidth={size.stroke} strokeLinecap="round" strokeLinejoin="round">
          <Path d={folder} fill={c.sheet} />
          <Path d="M59 84L56 28L115 17L130 27L136 77Z" fill={c.sticker} />
          <Path d="M115 17L117 30L130 27M68 38L108 31M68 44L119 36M69 51L98 46" />
          <Path d={cover} fill={c.butter} transform="translate(4 3)" stroke="none" />
          <Path d={cover} />
          <Path
            d="M106 95L112 85M112 95L120 82M118 95L127 80M124 95L132 82M130 95L136 84M136 95L141 87"
            strokeWidth={size.line}
            stroke={c.sketchInk}
          />
          <Path d="M75 68L111 67L108 77L72 78Z" fill={c.sheet} />
          <Path d="M15 103L60 106M130 107L181 104M156 34L168 25M160 40L172 39M43 29L37 19" />
        </G>
      </Svg>
      <Copy role="aside" muted style={styles.emptyMessage}>
        {empty[filter]}
      </Copy>
    </View>
  );
}

const ArchiveRow = memo(function ArchiveRow({ slip }: { slip: ArchiveSlip }) {
  const c = usePaper();
  const amount = money(slip.price_fen);
  const time = dateLabel(slip.due_ms ?? slip.event_ms);
  const status = filters[slip.status];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${slip.title}，${amount}，${status}，${time}${slip.due_ms ? '出柜' : '结案'}`}
      accessibilityHint={slip.due_ms ? '查看请示' : '重看或导出批复单'}
      onPress={() => router.push({ pathname: '/chamber', params: { id: slip.id } })}
      style={({ pressed }) => [styles.row, pressed && controls.press]}
    >
      <ProductPlate slip={slip} width={size.emblem} />
      <View style={[styles.summary, { borderBottomColor: c.hairline }]}>
        <View style={styles.subject}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[type.row, { color: c.ink }]}>
            {slip.title}
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={1.25}
            style={[type.caption, type.tabular, { color: c.secondary }]}
          >
            {time}
            {slip.due_ms ? ' 出柜' : ''}
          </Text>
        </View>
        <View style={styles.price}>
          <NumberText maxFontSizeMultiplier={1.25} style={type.row}>
            {amount}
          </NumberText>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[type.caption, { color: c.secondary }]}>
            {status}
          </Text>
        </View>
      </View>
    </Pressable>
  );
});

const renderRow = ({ item }: { item: ArchiveSlip }) => <ArchiveRow slip={item} />;
const getItemLayout = (_: unknown, index: number) => ({ index, length: size.row, offset: size.row * index });
const keyOf = (item: ArchiveSlip) => item.id;

export default function ArchiveScreen() {
  const c = usePaper();
  const safe = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  const compact = height < 500 || fontScale > 1.5;
  const { filter: requested, ts } = useLocalSearchParams<{ filter?: Filter; ts?: string }>();
  const [filter, select] = useState<Filter>('all');
  useLayoutEffect(() => {
    if (typeof requested === 'string' && Object.hasOwn(filters, requested)) select(requested);
  }, [requested, ts]);
  const { approved, vetoed, cooling } = useSummary();
  const entries = useRows<ArchiveSlip>(archiveRows);
  const loading = approved + vetoed + cooling > 0 && !entries.length;
  const rows = useMemo(
    () => (filter === 'all' ? entries : entries.filter((row) => row.status === filter)),
    [entries, filter],
  );
  return (
    <View
      style={[
        styles.page,
        {
          backgroundColor: c.paper,
          paddingTop: safe.top + space.sm,
          paddingLeft: safe.left,
          paddingRight: safe.right,
        },
      ]}
    >
      <View style={styles.column}>
        <Heading
          title="红头档案"
          icon={Archive}
          context={`已结案 ${vetoed + approved} · 冷静中 ${cooling}`}
        />
        {!compact && <ImpulseTimes />}
        <FilterBar value={filter} select={select} />
        <FlatList
          key={filter + (ts ?? '')}
          data={rows}
          renderItem={renderRow}
          keyExtractor={keyOf}
          getItemLayout={getItemLayout}
          windowSize={7}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            loading ? (
              <Copy muted style={styles.insight}>
                读取中…
              </Copy>
            ) : (
              <EmptyArchive filter={filter} />
            )
          }
          ListFooterComponent={compact ? ImpulseTimes : undefined}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center' },
  column: { flex: 1, width: '100%', maxWidth: size.content },
  list: { paddingBottom: space.section },
  insight: { marginHorizontal: space.side, marginVertical: space.sm, gap: space.xs },
  chartLine: { flexDirection: 'row', alignItems: 'center', gap: space.gap },
  chart: { flex: 1, maxWidth: 200 },
  axis: { flexDirection: 'row' },
  period: { flex: 1, gap: space.xs },
  filters: {
    flexDirection: 'row',
    marginHorizontal: space.side,
    gap: space.sm,
    borderBottomWidth: size.line,
  },
  mark: { height: size.waveHeight, marginTop: space.xxs },
  row: {
    flexDirection: 'row',
    marginHorizontal: space.side,
    height: size.row,
    gap: space.gap,
    alignItems: 'center',
  },
  summary: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: size.line,
    gap: space.sm,
  },
  subject: { flex: 1, gap: space.xxs },
  price: { maxWidth: '40%', alignItems: 'flex-end', gap: space.xxs },
  empty: { alignItems: 'center', gap: space.gap, marginHorizontal: space.side, marginTop: space.air },
  emptyMessage: { textAlign: 'center' },
});
