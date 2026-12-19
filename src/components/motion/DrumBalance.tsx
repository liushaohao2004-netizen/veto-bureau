import { Fragment, memo, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { money } from '@/components/paper/Journal';
import { usePaper } from '@/theme/theme';
import { motion, type } from '@/theme/tokens';
import { drumColumns } from './drum';
import { nearestTurn, springs } from './physics';

const faces = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const step = 80 * Math.PI / 180;
const widths = { digit: 0.61, currency: 0.70, point: 0.30 };

const Face = memo(function Face({ face, position, fontSize, height }: {
  face: number; position: SharedValue<number>; fontSize: number; height: number;
}) {
  const c = usePaper();
  const turn = useAnimatedStyle(() => {
    const delta = (((face - position.value) % 10 + 15) % 10) - 5;
    if (Math.abs(delta) >= 1.12) return { opacity: 0 };
    const theta = delta * step;
    const front = Math.max(0, Math.cos(theta));
    return {
      opacity: Math.max(0, (front - 0.18) / 0.82) ** 1.35,
      transform: [
        { translateY: Math.sin(theta) * height * 0.6 }, { scale: 0.86 + 0.14 * front },
        { perspective: 2 * height }, { rotateX: -theta + 'rad' },
      ],
    };
  });
  return (
    <Animated.Text allowFontScaling={false} style={[
      styles.digit, StyleSheet.absoluteFill, { color: c.ink, fontSize, lineHeight: height }, turn,
    ]}>{face}</Animated.Text>
  );
});

function Digit({ digit, next, order, direction, fontSize, height }: {
  digit: number; next: number; order: number; direction: number; fontSize: number; height: number;
}) {
  const position = useSharedValue(digit);
  useEffect(() => {
    if (digit === next) return;
    scheduleOnUI(() => {
      'worklet';
      cancelAnimation(position);
      const target = nearestTurn(position.value, next, direction);
      position.value = withDelay(order * motion.drumStepMs, withSpring(target, springs.drum));
    });
  }, [digit, next, order, position, direction]);
  return (
    <View style={{ width: fontSize * widths.digit, height, overflow: 'hidden' }}>
      {faces.map(face => <Face key={face} {...{ face, position, fontSize, height }} />)}
    </View>
  );
}

export function DrumBalance({ fen, size = type.display.fontSize }: { fen: number; size?: number }) {
  const c = usePaper();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  // The whole drum remembers the last committed amount. A new hundreds column
  // starts at zero on 0 → 100, but a remount at 100 starts directly at one.
  const [previousFen, setPreviousFen] = useState(fen);
  useEffect(() => { setPreviousFen(fen); }, [fen]);
  const direction = Math.sign(fen - previousFen);
  const formatted = money(fen);
  const amount = formatted.slice(1);
  const columns = drumColumns(previousFen, amount);
  const em = widths.currency + widths.digit * columns.length + (amount.includes('.') ? widths.point : 0);
  const fontSize = Math.min(size, width > 0 ? width / em : size);
  const height = Math.ceil(fontSize * 1.25);
  const symbol = [styles.digit, { fontSize, lineHeight: height, color: c.ink }];

  return (
    <View accessible accessibilityLabel={amount + ' 元'}
      onLayout={event => setWidth(Math.floor(event.nativeEvent.layout.width))}
      style={[styles.balance, { height }]}>
      {reduced ? <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={symbol}>
        {formatted}
      </Text> : <>
        <Text allowFontScaling={false} style={[symbol, { width: fontSize * widths.currency }]}>¥</Text>
        {columns.map(({ place, digit, next, order }) => (
          <Fragment key={place}>
            {place === 1 && <Text allowFontScaling={false}
              style={[symbol, { width: fontSize * widths.point }]}>.</Text>}
            <Digit {...{ digit, next, order, direction, fontSize, height }} />
          </Fragment>
        ))}
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  digit: { ...type.display, textAlign: 'center', includeFontPadding: false },
  balance: { flexDirection: 'row', overflow: 'hidden', alignSelf: 'stretch', alignItems: 'center' },
});
