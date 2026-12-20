import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { type Slip } from '@/db/types';
import { convert } from '@/domain/conversion';
import { usePaper } from '@/theme/theme';
import { depth, effect, motion, radius, size, space, type } from '@/theme/tokens';
import { ProductPlate, dateLabel } from '../Product';
import { Action } from '../paper/Controls';
import { money } from '../paper/Journal';
import { resistedDistance, springs, timings } from './physics';

export type DeskSlip = Pick<Slip,
  'id' | 'origin' | 'title' | 'price_fen' | 'hourly_fen' | 'reason' | 'image_path' | 'category' |
  'created_ms' | 'sync_state' | 'friend_name'
>;
type Handler = (slip: DeskSlip) => void;
const pageSize = 3;
const step = size.row + space.inset;
const full = 154;

function SlipCard({
  slip,
  onOpen,
  index,
  count,
  selected,
}: {
  slip: DeskSlip;
  onOpen: Handler;
  index: number;
  count: number;
  selected: SharedValue<number>;
}) {
  const c = usePaper();
  const reduced = useReducedMotion();
  const back = count - 1 - index;
  const top = useSharedValue(index * step);
  const scale = useSharedValue(1 - back * 0.025);
  const height = useSharedValue(back ? step + space.pad : full);
  const pressed = useSharedValue(0);
  const drag = useSharedValue(0);
  const open = () => onOpen(slip);
  const value = slip.origin === 'guest' ? null : convert(slip.price_fen, slip.hourly_fen);
  const source = slip.sync_state === 'queued'
    ? '待送达 · ' + slip.friend_name
    : slip.sync_state === 'waiting'
    ? '待批阅 · ' + slip.friend_name
    : slip.origin === 'demo' ? '体验折' : slip.origin === 'guest' ? '代批折' : '请示折';

  useAnimatedReaction(
    () => selected.value,
    (active) => {
      const tucked = active >= 0 && active !== index;
      const rank = index > active ? index - 1 : index;
      const delay = tucked ? timings.stagger * (rank + 1) : 0;
      const animate = (to: number) => (reduced ? to : withDelay(delay, withSpring(to, springs.release)));
      top.value = animate(active < 0 ? index * step : tucked ? full + space.sm + rank * step : 0);
      scale.value = animate(active < 0 ? 1 - back * 0.025 : tucked ? (rank === 0 ? 0.93 : 0.965) : 1);
      height.value = animate(active < 0 ? (back ? step + space.pad : full) : tucked ? step - space.sm : full);
    },
  );

  // A stationary Android tap can end without a pan ever activating.
  const tap = useTapGesture({
    maxDeltaX: 7.99,
    maxDeltaY: 7.99,
    onActivate: () => {
      'worklet';
      scheduleOnRN(open);
    },
  });
  const pan = usePanGesture({
    maxPointers: 1,
    activeOffsetY: [-8, 8],
    onBegin: () => {
      'worklet';
      if (!reduced) pressed.value = withSpring(1, springs.press);
    },
    onUpdate: (event) => {
      'worklet';
      if (!reduced) drag.value = resistedDistance(event.translationY);
    },
    onDeactivate: (event) => {
      'worklet';
      if (event.canceled) return;
      const dy = event.translationY;
      if (dy < -motion.dragThreshold) selected.value = index;
      else if (dy > motion.dragThreshold) selected.value = -1;
    },
    onFinalize: () => {
      'worklet';
      pressed.value = withSpring(0, springs.release);
      drag.value = withSpring(0, springs.release);
    },
  });

  const gesture = useCompetingGestures(tap, pan);
  const style = useAnimatedStyle(() => {
    const lifted = selected.value === index;
    return {
      zIndex: lifted ? count + 1 : index,
      height: height.value,
      transform: [
        { translateY: top.value + drag.value - (lifted ? 0 : pressed.value * motion.peek) },
        { scale: scale.value * (lifted ? 1 - (1 - effect.pressScale) * pressed.value : 1) },
      ],
    };
  });
  const detail = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, (height.value - step - space.pad) / 60)),
  }));
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'activate') open();
        }}
        accessibilityLabel={source + '，' + slip.title + '，' + money(slip.price_fen) + '，' + slip.reason}
        accessibilityHint="打开批阅"
        style={[
          styles.card,
          depth(c, 'plate'),
          {
            backgroundColor: back % 2 ? c.sheet : c.sticker,
            borderColor: c.stickerEdge,
          },
          style,
        ]}
      >
        <View style={styles.header}>
          <ProductPlate slip={slip} width={33} />
          <View style={styles.name}>
            <Text numberOfLines={1} style={[type.row, { color: c.ink }]}>
              {slip.title}
            </Text>
            <Text numberOfLines={1} style={[type.label, { color: c.secondary }]}>
              {slip.sync_state ? source : source + ' · ' + dateLabel(slip.created_ms)}
            </Text>
          </View>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.price, { color: c.ink }]}>
            {money(slip.price_fen)}
          </Text>
        </View>
        <Animated.View style={[styles.detail, { borderTopColor: c.hairline }, detail]}>
          <Text numberOfLines={1} style={[type.note, { color: c.ink }]}>
            {slip.reason ? '「' + slip.reason + '」' : '未填理由'}
          </Text>
          <Text numberOfLines={1} style={[type.aside, { color: c.secondary }]}>
            {value ? '工时 ' + value.hours + ' 小时' : '好友来折'}
          </Text>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

function Drawer({ slips, onOpen }: { slips: DeskSlip[]; onOpen: Handler }) {
  const selected = useSharedValue(-1);
  return (
    <View style={{ height: full + step * (slips.length - 1) }}>
      {slips.map((slip, index) => (
        <SlipCard key={slip.id} count={slips.length} {...{ slip, index, onOpen, selected }} />
      ))}
    </View>
  );
}

export function SlipCardStack({ slips, onOpen }: { slips: readonly DeskSlip[]; onOpen: Handler }) {
  const [page, setPage] = useState(0);
  const c = usePaper();
  if (!slips.length) return null;
  const pages = Math.ceil(slips.length / pageSize);
  const current = Math.min(page, pages - 1);
  const batch = slips.slice(current * pageSize, (current + 1) * pageSize);
  return (
    <View style={styles.group}>
      <Drawer key={batch.map((entry) => entry.id).join(':')} slips={batch} onOpen={onOpen} />
      {pages > 1 && (
        <View style={styles.pager}>
          <Action disabled={current === 0} label="上一叠" onPress={() => setPage(current - 1)} />
          <Text style={[type.caption, { color: c.secondary }]}>{current + 1} / {pages}</Text>
          <Action disabled={current + 1 === pages} label="下一叠" onPress={() => setPage(current + 1)} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginHorizontal: space.side, marginTop: space.pad },
  card: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderWidth: size.edge,
    borderRadius: radius.sticker,
    paddingHorizontal: space.pad,
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', height: size.row, alignItems: 'center', gap: space.gap },
  name: { flex: 1, gap: space.xxs },
  price: { ...type.figure, maxWidth: '45%' },
  detail: { marginTop: space.xs, paddingTop: space.gap, borderTopWidth: size.line, gap: space.xs },
  pager: {
    minHeight: size.touch,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
  },
});
