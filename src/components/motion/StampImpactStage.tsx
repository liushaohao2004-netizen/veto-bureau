import type { PropsWithChildren, ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, Line } from 'react-native-svg';
import { motion, space } from '@/theme/tokens';
import { usePaper } from '@/theme/theme';
import { Sheet } from '@/components/paper';
import { Seal, type Decision } from './Seal';
import { impactBounds, impactTransform, rebound, stampLayout, timings } from './physics';
import type { StampState } from './useStamp';

const center = 216;
const splashSize = center * 2;
const Drop = Animated.createAnimatedComponent(Circle);
const Streak = Animated.createAnimatedComponent(Line);

// Fixed launch vectors avoid allocating or randomising particles on impact.
const particles = Array.from({ length: 16 }, (_, i) => {
  const a = (Math.PI * (i + 0.5)) / 16;
  const speed = 0.66 + ((i * 41) % 51) / 100;
  const vx = speed * Math.cos(a);
  const vy = 0.2 + speed * 0.65 * Math.sin(a);
  return {
    vx,
    vy,
    x: center + Math.cos(a) * 45,
    y: center - Math.sin(a) * 40,
    radius: 1.3 + (i % 4) * 0.55,
    long: i % 3 === 0,
  };
});

function Particle({
  item,
  ink,
  elapsed,
  unit,
}: {
  item: (typeof particles)[number];
  ink: string;
  elapsed: Readonly<SharedValue<number>>;
  unit: SharedValue<number>;
}) {
  const props = useAnimatedProps<Record<'opacity' | 'cx' | 'cy' | 'x1' | 'y1' | 'x2' | 'y2', number>>(() => {
    const t = Math.max(0, elapsed.value / 1000);
    const s = (1 - Math.exp(-1.6 * t)) / 1.6;
    const dy = 1.6 * t * t - item.vy * s;
    // Stop at paper level. Each bead has its own flight time.
    const inFlight = elapsed.value >= 0 && dy <= 0 && elapsed.value < timings.droplets;
    const opacity = inFlight ? Math.min(1, (timings.droplets - elapsed.value) / 85) : 0;
    const x = item.x + item.vx * unit.value * s;
    const y = item.y + dy * unit.value;
    return item.long
      ? { opacity, x1: x, y1: y, x2: x - item.vx * 8, y2: y + (item.vy - 3.2 * t) * 8 }
      : { opacity, cx: x, cy: y };
  });
  return item.long ? (
    <Streak stroke={ink} animatedProps={props} strokeWidth={item.radius} strokeLinecap="round" />
  ) : (
    <Drop fill={ink} animatedProps={props} r={item.radius} />
  );
}

function Splash({ state, unit, decision }: {
  state: StampState;
  unit: SharedValue<number>;
  decision: Decision;
}) {
  const c = usePaper();
  const ink = decision === 'vetoed' ? c.vermilionSeal : c.green;
  const { elapsed, side } = state;
  // Keep Android SVG brushes static. Only the selected layer advances its 16 trajectories.
  const flight = useDerivedValue(() => side.value === decision ? elapsed.value : -1);
  const visible = useAnimatedStyle(() => ({ opacity: flight.value >= 0 && flight.value < timings.droplets ? 1 : 0 }));
  return (
    <Animated.View style={[styles.splash, visible]}>
      <Svg width={splashSize} height={splashSize}>
        {particles.map((item, i) => (
          <Particle key={i} item={item} ink={ink} unit={unit} elapsed={flight} />
        ))}
      </Svg>
    </Animated.View>
  );
}

type StageProps = { state: StampState; seal?: string; proxy?: boolean };

function Impression({ state, seal, proxy, decision, diameter }: StageProps & { decision: Decision; diameter: number }) {
  const { side } = state;
  const style = useAnimatedStyle(() => ({ opacity: side.value === decision ? 1 : 0 }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      <Seal {...{ seal, proxy, decision }} size={diameter} />
    </Animated.View>
  );
}

export function StampImpactStage({ state, seal, proxy, petition, children }: PropsWithChildren<StageProps & { petition: ReactNode }>) {
  const { diameter, slot } = stampLayout(useWindowDimensions().width);
  const unit = useSharedValue(0);
  const clearance = useSharedValue<number>(space.wide);
  const reduced = useReducedMotion();
  const spacing = useAnimatedStyle(() => ({ marginBottom: reduced ? space.pad : clearance.value }));
  const { charge, angle, pressing, pressure, elapsed } = state;
  const shake = useAnimatedStyle(() => {
    const ms = elapsed.value;
    if (reduced) return { transform: [] };
    if (ms < 0) return { transform: [{ scale: pressure.value }] };
    return { transform: impactTransform(ms, unit.value) };
  });
  const stamp = useAnimatedStyle(() => {
    const ms = elapsed.value;
    const rotate = { rotate: angle.value + 'deg' };
    if (ms < 0) {
      const p = Math.max(0, 1 - ((1 - charge.value) * motion.holdMs) / motion.fallMs);
      return {
        opacity: pressing.value && !reduced ? p * 0.85 : 0,
        transform: [rotate, { scale: reduced ? 1 : 1.45 - 0.45 * p * p }],
      };
    }
    return { opacity: 1, transform: reduced ? [rotate] : [rotate, ...rebound(ms)] };
  });
  return (
    <Animated.View
      style={[spacing, shake]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        const bounds = impactBounds(width, height);
        unit.value = bounds.unit;
        clearance.value = bounds.clearance;
      }}
    >
      <Sheet style={styles.sheet}>
        {petition}
        <View style={styles.row}>
          <View style={styles.note}>{children}</View>
          <View pointerEvents="none" importantForAccessibility="no-hide-descendants"
            style={[styles.land, { width: slot, height: slot }]}>
            <Animated.View style={[{ width: diameter, height: diameter }, stamp]}>
              <Impression {...{ state, seal, proxy, diameter }} decision="vetoed" />
              <Impression {...{ state, seal, proxy, diameter }} decision="approved" />
            </Animated.View>
            {!reduced && (
              <>
                <Splash state={state} unit={unit} decision="vetoed" />
                <Splash state={state} unit={unit} decision="approved" />
              </>
            )}
          </View>
        </View>
      </Sheet>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: space.pad },
  row: { flexDirection: 'row', gap: space.inset },
  note: { flex: 1, gap: space.xs },
  land: { alignSelf: 'flex-end', alignItems: 'center', justifyContent: 'center' },
  splash: {
    position: 'absolute', width: splashSize, height: splashSize,
    left: '50%', top: '50%', marginLeft: -center, marginTop: -center,
  },
});
