import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { usePaper } from '@/theme/theme';
import { radius, size, space, type } from '@/theme/tokens';
import { NumberText } from './index';

export function money(fen: number) {
  return '¥' + (fen / 100).toFixed(fen % 100 ? 2 : 0);
}

export function Heading({
  title,
  icon: Icon,
  context = '剁手审批局',
  action,
}: {
  title: string;
  icon: LucideIcon;
  context?: string;
  action?: ReactNode;
}) {
  const c = usePaper();
  return (
    <View style={styles.header}>
      <View style={styles.avatar}>
        <View style={[styles.spot, { backgroundColor: c.butter }]} />
        <View
          style={[
            StyleSheet.absoluteFill,
            { borderRadius: radius.pill, borderColor: c.ink, borderWidth: size.tabRule },
          ]}
        />
        <Icon color={c.sketchInk} size={size.icon} strokeWidth={size.stroke} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[type.label, { color: c.secondary }]}>{context}</Text>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[type.title, { color: c.ink }]}
        >
          {title}
        </Text>
      </View>
      {action}
    </View>
  );
}

export function Row({ label, value }: { label: string; value: string | number }) {
  const c = usePaper();
  return (
    <View style={[styles.row, { borderBottomColor: c.hairline }]}>
      <Text style={[type.row, { color: c.ink }]}>{label}</Text>
      <NumberText style={[type.smallFigure, styles.value, { color: c.warmInk }]}>{value}</NumberText>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    marginHorizontal: space.side,
    marginBottom: space.side,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.gap,
  },
  avatar: {
    width: size.emblem,
    height: size.emblem,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spot: {
    ...StyleSheet.absoluteFill,
    transform: [{ translateX: 3 }, { translateY: 2 }],
    borderRadius: radius.pill,
  },
  row: {
    minHeight: size.row,
    flexDirection: 'row',
    gap: space.gap,
    alignItems: 'center',
    marginHorizontal: space.side,
    borderBottomWidth: size.line,
  },
  value: { flex: 1, textAlign: 'right' },
});
