import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  FlatList, PixelRatio, Pressable, ScrollView, StyleSheet, Text, View,
  type LayoutRectangle, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Pencil from 'lucide-react-native/icons/pencil';
import Plus from 'lucide-react-native/icons/plus';
import Pin from 'lucide-react-native/icons/pin';
import { progressPercent, type VaultBalance } from '@/db/vaults';
import { usePaper } from '@/theme/theme';
import { radius, size, space, type } from '@/theme/tokens';
import { DrumBalance } from './motion';
import { Sheet, Squiggle } from './paper';
import { Action, Copy, styles } from './paper/Controls';
import { money } from './paper/Journal';
import { CoinSketch } from './paper/Sketch';

type Props = {
  active: VaultBalance[];
  selectedId: string;
  defaultId: string | null;
  busy: boolean;
  onView: (id: string) => void;
  onEdit: (vault: VaultBalance) => void;
  onCreate: () => void;
  onDefault?: (vault: VaultBalance) => void;
};

function Ruler({ total, target_fen }: VaultBalance) {
  const c = usePaper();
  const ratio = Math.min(1, total / target_fen);
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="心愿进度"
      accessibilityValue={{ min: 0, max: 100, now: progressPercent(total, target_fen) }}>
      <View style={local.marks}>
        {Array.from({ length: 41 }, (_, i) => (
          <View key={i} style={{
            width: i % 10 === 0 ? 2 : 1,
            height: i % 10 === 0 ? 16 : i % 5 === 0 ? 11 : 6,
            backgroundColor: i <= ratio * 40 ? c.green : c.faint,
          }} />
        ))}
      </View>
      <View style={{ height: size.ruler, backgroundColor: c.hairline }}>
        <View style={{ width: `${ratio * 100}%`, height: size.ruler, backgroundColor: c.green }} />
      </View>
    </View>
  );
}

function VaultCard({ item, active, busy, defaultId, onDefault, onEdit }: Props & { item: VaultBalance }) {
  const c = usePaper();
  const left = item.target_fen - item.total;
  return (
    <Sheet style={local.sheet}>
      <View style={styles.line}>
        <Text numberOfLines={2} style={[type.section, { flex: 1, color: c.ink }]}>{item.name}</Text>
        {active.length > 1 && (item.id === defaultId ? (
          <View style={[styles.line, { gap: space.xxs }]}>
            <Pin size={space.head} color={c.secondary} strokeWidth={size.stroke} />
            <Copy role="label" muted>默认</Copy>
          </View>
        ) : onDefault && (
          <Action label="设为默认" disabled={busy} onPress={() => onDefault(item)} />
        ))}
        <Action label="编辑" disabled={busy}
          icon={<Pencil size={size.icon} color={c.ink} strokeWidth={size.stroke} />}
          onPress={() => onEdit(item)} />
      </View>
      <View style={styles.line}>
        <View style={{ flex: 1 }}><DrumBalance fen={item.total} size={44} /></View>
        <CoinSketch />
      </View>
      <Ruler {...item} />
      <View style={[styles.wrap, { justifyContent: 'space-between' }]}>
        <Copy role="aside" muted>目标 {money(item.target_fen)}</Copy>
        <Copy role="row">{left <= 0 ? '心愿达成' : '还差 ' + money(left)}</Copy>
      </View>
    </Sheet>
  );
}

function Overview({ active, selectedId, onView, onCreate, width }: Pick<Props,
  'active' | 'selectedId' | 'onView' | 'onCreate'> & { width: number }) {
  const c = usePaper();
  const reduced = useReducedMotion();
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const positions = useRef(new Map<string, LayoutRectangle>());
  function reveal(id: string, animated: boolean) {
    const rect = positions.current.get(id);
    if (rect) strip.current?.scrollTo({ x: Math.max(0, rect.x + (rect.width - width) / 2), animated });
  }
  useEffect(() => {
    reveal(selectedId, !reduced);
  }, [selectedId, width, reduced]);
  return (
    <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false}
      contentContainerStyle={local.strip} style={{ flexGrow: 0 }}>
      {active.map(item => {
        const selected = selectedId === item.id;
        const color = selected ? c.sketchInk : c.secondary;
        const percent = progressPercent(item.total, item.target_fen);
        return (
          <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected }}
            accessibilityLabel={item.name + '，进度 ' + percent + '%'}
            onLayout={event => {
              positions.current.set(item.id, event.nativeEvent.layout);
              if (selected) reveal(item.id, false);
            }}
            style={({ pressed }) => [styles.action, pressed && styles.press]}
            onPress={() => onView(item.id)}>
            <View style={[styles.line, local.tag, {
              backgroundColor: selected ? c.butter : c.sheet,
              borderColor: selected ? c.butter : c.hairline,
            }]}>
              <Text numberOfLines={1} style={[type.label, { color, maxWidth: width * 0.3 }]}>{item.name}</Text>
              <Text style={[type.label, type.tabular, { color }]}>· {percent}%</Text>
            </View>
          </Pressable>
        );
      })}
      <Action label="新建" icon={<Plus color={c.ink} size={space.pad} strokeWidth={size.stroke} />} onPress={onCreate} />
    </ScrollView>
  );
}

function Pages({ width, ...props }: Props & { width: number }) {
  const { active, selectedId, onView, onCreate, onDefault } = props;
  const c = usePaper();
  const reduced = useReducedMotion();
  const list = useRef<FlatList<VaultBalance | null>>(null);
  const [creating, setCreating] = useState(false);
  const single = active.length === 1;
  const pages = single ? [active[0]!, null] : active;
  const index = single && creating ? 1 : active.findIndex(v => v.id === selectedId);
  // Both end gutters centre the first and last cards. The rest of the gutter shows the next sheet.
  const stride = PixelRatio.roundToNearestPixel(width - 2 * space.action);
  const position = useRef(index);
  useEffect(() => {
    if (position.current === index) return;
    position.current = index;
    list.current?.scrollToOffset({ offset: index * stride, animated: !reduced });
  }, [index, stride, reduced]);

  function settle(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const offset = event.nativeEvent.contentOffset.x;
    const next = Math.min(pages.length - 1, Math.max(0, Math.round(offset / stride)));
    if (next === position.current) return;
    position.current = next;
    const vault = pages[next];
    setCreating(!vault);
    if (vault) onView(vault.id);
  }
  return (
    <>
      {!single && <Overview {...props} width={width} />}
      <FlatList<VaultBalance | null>
        ref={list} data={pages} horizontal showsHorizontalScrollIndicator={false}
        keyExtractor={item => item ? 'vault-' + item.id : 'new'}
        initialScrollIndex={index} initialNumToRender={3} windowSize={5}
        getItemLayout={(_, i) => ({ index: i, length: stride, offset: stride * i })}
        decelerationRate="fast" snapToInterval={stride} snapToAlignment="start"
        contentContainerStyle={local.rail}
        onMomentumScrollEnd={settle}
        onScrollEndDrag={event => {
          if (!event.nativeEvent.velocity?.x) settle(event);
        }}
        renderItem={({ item }) => (
          <View style={{ width: stride, paddingRight: space.gap }}>
            {item ? <VaultCard {...props} item={item} /> : (
              <Pressable accessibilityRole="button" accessibilityLabel="新建更多心愿"
                onPress={onCreate} style={({ pressed }) => [local.create, {
                  backgroundColor: c.sheet, borderColor: c.faint,
                }, pressed && styles.press]}>
                <View style={[local.plus, { backgroundColor: c.butter }]}>
                  <Plus color={c.sketchInk} size={space.section} strokeWidth={size.stroke} />
                </View>
                <Copy role="row">新建更多心愿</Copy>
                {onDefault ? <Squiggle width={size.touch} /> : <Copy role="caption" muted>正式编制</Copy>}
              </Pressable>
            )}
          </View>
        )}
      />
      <View style={local.dots} accessible accessibilityLabel={`第 ${index + 1} 张，共 ${pages.length} 张`}>
        {pages.length > 9 ? <Copy role="caption" muted>{index + 1} / {pages.length}</Copy> :
          pages.map((_, i) => (
            <View key={i} style={[local.dot, {
              width: index === i ? space.head : radius.tiny, backgroundColor: index === i ? c.ink : c.faint,
            }]} />
          ))}
      </View>
    </>
  );
}

export function VaultCarousel(props: Props) {
  const [width, setWidth] = useState(0);
  // Only rebuild snap offsets when the window or the ordered set of wishes changes.
  const key = width + ':' + props.active.map(v => v.id).join(':');
  return (
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {width > 0 && <Pages key={key} width={width} {...props} />}
    </View>
  );
}

const local = StyleSheet.create({
  strip: { paddingHorizontal: space.side, gap: space.sm, marginBottom: space.sm },
  tag: {
    borderRadius: radius.note, borderWidth: size.line, paddingVertical: space.sm, paddingHorizontal: space.gap,
    gap: space.xs,
  },
  rail: { paddingLeft: space.action + space.gap / 2, paddingRight: space.action - space.gap / 2 },
  sheet: { flexGrow: 1, marginHorizontal: 0, paddingHorizontal: space.pad, gap: space.gap, justifyContent: 'space-between' },
  marks: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: space.xs },
  create: {
    flexGrow: 1, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sheet,
    gap: space.sm, borderStyle: 'dashed', borderWidth: size.line, paddingVertical: space.side,
  },
  plus: { width: size.touch, height: size.touch, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space.sm, marginTop: space.gap },
  dot: { height: radius.tiny, borderRadius: radius.pill },
});
