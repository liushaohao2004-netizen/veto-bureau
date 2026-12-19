import { useEffect, useState, type PropsWithChildren, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { GestureDetector, GestureStateManager, useManualGesture } from 'react-native-gesture-handler';
import Animated, { Easing, SlideInDown, useReducedMotion } from 'react-native-reanimated';
import { space } from '@/theme/tokens';
import { HoldStampButton } from './HoldStampButton';
import { StampImpactStage } from './StampImpactStage';
import { useStamp, type StampOptions } from './useStamp';

type Controls = StampOptions & {
  petition: ReactNode;
  seal?: string;
  proxy?: boolean;
  vetoOnly?: boolean;
  approveOnly?: boolean;
};

export function StampControls({ children, petition, seal, proxy, vetoOnly, approveOnly, ...options }: PropsWithChildren<Controls>) {
  const state = useStamp(options);
  const { cancel } = state;
  const [reader, setReader] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isScreenReaderEnabled().then(enabled => { if (alive) setReader(enabled); });
    const listener = AccessibilityInfo.addEventListener('screenReaderChanged', setReader);
    return () => { alive = false; listener.remove(); };
  }, []);

  // Also cover a second contact outside the original button or on the opposing side.
  const guard = useManualGesture({
    enabled: !reader,
    onTouchesDown: event => {
      'worklet';
      if (event.numberOfTouches > 1) cancel();
    },
    onTouchesUp: event => {
      'worklet';
      if (event.numberOfTouches <= 1) GestureStateManager.fail(event.handlerTag);
    },
  });
  const props = { reader, state, disabled: !!options.disabled };
  return (
    <GestureDetector gesture={guard}>
      <View collapsable={false}>
        <StampImpactStage {...{ state, seal, proxy, petition }}>{children}</StampImpactStage>
        <View style={styles.actions}>
          {!approveOnly && <HoldStampButton {...props} decision="vetoed" />}
          {!vetoOnly && <HoldStampButton {...props} decision="approved" />}
        </View>
      </View>
    </GestureDetector>
  );
}

const slide = SlideInDown.duration(285).easing(Easing.out(Easing.cubic));

export function PreviewSlide({ children }: PropsWithChildren) {
  const reduced = useReducedMotion();
  return <Animated.View style={styles.preview} entering={reduced ? undefined : slide}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  preview: { flex: 1 },
  actions: { flexDirection: 'row', gap: space.gap, marginHorizontal: space.side },
});
