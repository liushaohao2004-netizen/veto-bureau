import type { PropsWithChildren } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions,
  type ScrollViewProps, type StyleProp, type TextProps, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { type LucideIcon } from 'lucide-react-native';
import { depth, effect, radius, size, space, type, type PlateGround } from '@/theme/tokens';
import { usePaper } from '@/theme/theme';
import { useKeyboardHeight } from './useKeyboardHeight';

type Block = PropsWithChildren<{ style?: StyleProp<ViewStyle> }>;

export function Paper({ children, modal = false, sheet = false, refreshControl }: PropsWithChildren<{
  modal?: boolean;
  sheet?: boolean;
  refreshControl?: ScrollViewProps['refreshControl'];
}>) {
  const c = usePaper();
  const insets = useSafeAreaInsets();
  const { keyboardHeight, inset, onLayout, scrollProps } = useKeyboardHeight(insets.top, insets.bottom);
  return (
    <View onLayout={onLayout} style={{
      flex: 1, backgroundColor: sheet ? c.sheet : c.paper, paddingTop: insets.top, paddingBottom: inset,
    }}>
      <ScrollView
        {...scrollProps}
        refreshControl={refreshControl}
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.page, {
          paddingTop: space.sm, paddingLeft: insets.left, paddingRight: insets.right,
          paddingBottom: space.section + (modal && !keyboardHeight ? insets.bottom : 0),
        }]}
        keyboardShouldPersistTaps="handled">
        <View style={styles.column}>{children}</View>
      </ScrollView>
    </View>
  );
}

export function Sheet({ children, style }: Block) {
  const c = usePaper();
  return (
    <View style={[styles.sheet, { backgroundColor: c.sheet, borderColor: c.hairline }, style]}>
      {children}
    </View>
  );
}

export function Sticker({ children, style, tilt = -2 }: Block & { tilt?: number }) {
  const c = usePaper();
  return (
    <View style={[styles.sticker, depth(c, 'sticker'), {
      backgroundColor: c.sticker, borderColor: c.stickerEdge,
      transform: [{ rotate: `${tilt}deg` }],
    }, style]}>
      {children}
    </View>
  );
}

type PlateProps = {
  ground: PlateGround;
  width?: number;
  serial?: string;
  tilted?: boolean;
} & ({ uri: string; label: string } | { icon: LucideIcon });

export function PicturePlate(props: PlateProps) {
  const c = usePaper();
  const compact = useWindowDimensions().width <= size.compact;
  const { ground, width = compact ? size.compactPlate : size.plate, serial, tilted } = props;
  const large = width >= 80;
  const hero = width >= size.detailPlate;
  const line = ground === 'dark' ? c.butter : c.plateInk;
  const round = hero ? radius.large : large ? radius.plate : radius.row;
  const Icon = 'icon' in props ? props.icon : null;
  return (
    <View style={[styles.plate, depth(c, hero ? 'hero' : large ? 'plate' : 'tiny'), {
      width, backgroundColor: c.plate[ground], borderRadius: round, borderColor: c.plateEdge,
      transform: [{ rotate: `${tilted ? effect.plateAngle : 0}deg` }],
    }]}>
      {'uri' in props && (
        <Image accessibilityLabel={props.label} source={{ uri: props.uri }} resizeMode="cover"
          style={[StyleSheet.absoluteFill, { borderRadius: round }]} />
      )}
      {large && <View pointerEvents="none" style={[styles.keyline, { borderColor: line }]} />}
      {Icon && (
        <>
          {large && serial && <NumberText style={[styles.serial, { color: line }]}>{serial}</NumberText>}
          <View style={[styles.disc, { width: width * 0.68,
            backgroundColor: ground === 'dark' ? c.plateDark : c.plateLight,
            marginTop: large && serial ? space.note : 0 }]}>
            <Icon color={line} size={width * 0.45} strokeWidth={size.stroke} />
          </View>
        </>
      )}
    </View>
  );
}

export function Squiggle({ width = size.wave }: { width?: number }) {
  const c = usePaper();
  const count = Math.max(1, Math.round((width - 2) / 4.5));
  const step = (width - 2) / count;
  let d = 'M1 3';
  for (let i = 0; i < count; i++) {
    d += ` q${step / 2} ${i % 2 ? 3.5 : -3.5} ${step} 0`;
  }
  return (
    <Svg width={width} height={size.waveHeight} accessible={false}>
      <Path d={d} fill="none" stroke={c.ink} strokeWidth={size.indicator} strokeLinecap="round" />
    </Svg>
  );
}

export function NumberText({ style, ...props }: TextProps) {
  const c = usePaper();
  return <Text numberOfLines={1} adjustsFontSizeToFit {...props}
    style={[type.figure, { color: c.ink }, style, type.tabular]} />;
}

export function CapsuleButton({ label, onPress, disabled = false }: {
  label: string; onPress: () => void; disabled?: boolean;
}) {
  const c = usePaper();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={({ pressed }) => [
        styles.capsule, { backgroundColor: c.ink },
        disabled && styles.disabled, pressed && styles.pressed,
      ]}>
      <Text style={[type.button, { color: c.paper }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: 'center', paddingBottom: space.section },
  column: { width: '100%', maxWidth: size.content, flexGrow: 1 },
  sheet: {
    marginHorizontal: space.pad, paddingHorizontal: space.inset, paddingVertical: space.pad,
    borderWidth: size.line, borderRadius: radius.sheet,
  },
  sticker: {
    marginHorizontal: space.side, borderWidth: size.edge,
    borderRadius: radius.sticker, padding: space.pad,
  },
  plate: {
    aspectRatio: 3 / 4, borderWidth: size.edge, alignItems: 'center', justifyContent: 'center',
  },
  keyline: { position: 'absolute', inset: 6, borderWidth: 0.9, opacity: 0.55, borderRadius: radius.tiny },
  serial: { ...type.micro, position: 'absolute', top: space.gap },
  disc: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, aspectRatio: 1 },
  capsule: {
    marginHorizontal: space.action, paddingVertical: space.sm, minHeight: size.capsule,
    paddingHorizontal: space.pad, justifyContent: 'center', alignItems: 'center', borderRadius: radius.pill,
  },
  disabled: { opacity: effect.disabled },
  pressed: { opacity: effect.pressed, transform: [{ scale: effect.pressScale }] },
});
