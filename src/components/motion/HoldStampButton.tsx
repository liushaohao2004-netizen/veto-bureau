import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, useLongPressGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import Stamp from 'lucide-react-native/icons/stamp';
import { usePaper } from '@/theme/theme';
import { effect, motion, radius, size, space, type } from '@/theme/tokens';
import type { Decision } from './Seal';
import type { StampState } from './useStamp';

export function HoldStampButton({ state, decision, disabled, reader }: {
  state: StampState; decision: Decision; disabled: boolean; reader: boolean;
}) {
  const c = usePaper();
  const reduced = useReducedMotion();
  const { start, impact, cancel, side, charge } = state;
  const width = useSharedValue(0);
  const [asked, setAsked] = useState(false);
  const ink = decision === 'vetoed' ? c.vermilionSeal : c.green;
  const word = decision === 'vetoed' ? '驳回' : '准奏';
  const label = '长按' + word;

  // Android measures this duration with SystemClock.uptimeMillis. Only native
  // activation can commit, even if a visual animation jumps to its last frame.
  const hold = useLongPressGesture({
    enabled: !disabled && !reader,
    minDuration: motion.holdMs,
    numberOfPointers: 1,
    shouldCancelWhenOutside: true,
    maxDistance: 10000,
    onBegin: () => {
      'worklet';
      start(decision);
    },
    onActivate: () => {
      'worklet';
      impact(decision);
    },
    onFinalize: () => {
      'worklet';
      if (side.value === decision) cancel();
    },
  });
  const fill = useAnimatedStyle(() => {
    const progress = side.value === decision ? charge.value : 0;
    if (reduced) return { opacity: progress };
    return {
      opacity: progress > 0 ? 1 : 0,
      transform: [{ translateX: (progress - 1) * width.value }],
    };
  });
  const counter = useAnimatedStyle(() => ({
    transform: [{ translateX: reduced ? 0 : (1 - charge.value) * width.value }],
  }));
  const labelRow = (color: string, icon: string) => (
    <View style={styles.content}>
      <Stamp size={size.icon} color={icon} strokeWidth={size.stroke} />
      <Text numberOfLines={1} adjustsFontSizeToFit style={[type.button, { color }]}>{label}</Text>
    </View>
  );

  if (reader) {
    const approve = () => {
      if (!asked) {
        setAsked(true);
        return;
      }
      setAsked(false);
      scheduleOnUI(() => {
        'worklet';
        start(decision);
        impact(decision);
      });
    };
    return (
      <View style={styles.column}>
        <Pressable disabled={disabled} accessibilityRole="button"
          accessibilityHint={asked ? '再次激活后盖章并结案' : '激活后需要再次确认'}
          onPress={approve} style={[styles.button, { backgroundColor: c.ink }]}>
          <Text accessibilityLiveRegion="polite" style={[type.button, { color: c.paper }]}>
            {(asked ? '确认' : '选择') + word}
          </Text>
        </Pressable>
        {asked && <Pressable accessibilityRole="button" style={styles.cancel} onPress={() => setAsked(false)}>
          <Text style={[type.body, { color: c.ink }]}>取消{word}</Text>
        </Pressable>}
      </View>
    );
  }

  return (
    <GestureDetector gesture={hold}>
      <View accessible accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ disabled }} onLayout={event => { width.value = event.nativeEvent.layout.width; }}
        style={[styles.column, styles.button, { backgroundColor: c.sticker, opacity: disabled ? effect.disabled : 1 }]}>
        {labelRow(c.ink, ink)}
        <Animated.View pointerEvents="none" style={[styles.fill, { backgroundColor: ink }, fill]}>
          <Animated.View style={counter}>{labelRow(c.paper, c.paper)}</Animated.View>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1 },
  button: { height: size.capsule, borderRadius: radius.pill, overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
  fill: { ...StyleSheet.absoluteFill, overflow: 'hidden', justifyContent: 'center' },
  content: { flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm },
  cancel: { minHeight: size.touch, alignItems: 'center', justifyContent: 'center' },
});
