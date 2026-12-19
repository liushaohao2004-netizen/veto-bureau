import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import Stamp from 'lucide-react-native/icons/stamp';
import PiggyBank from 'lucide-react-native/icons/piggy-bank';
import Archive from 'lucide-react-native/icons/archive';
import Landmark from 'lucide-react-native/icons/landmark';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { Squiggle } from '@/components/paper';
import { usePaper } from '@/theme/theme';
import { effect, size, space, type } from '@/theme/tokens';

const tabs = [
  { name: 'index', title: '批阅台', icon: Stamp },
  { name: 'vault', title: '心愿罐', icon: PiggyBank },
  { name: 'archive', title: '红头档案', icon: Archive },
  { name: 'bureau', title: '审批局', icon: Landmark },
];

function PaperTabs({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const c = usePaper();
  const safe = useSafeAreaInsets();
  return (
    <View style={{ backgroundColor: c.paper, paddingBottom: safe.bottom }}>
      <Svg width="100%" height={size.waveHeight} viewBox="0 0 400 6" preserveAspectRatio="none">
        <Path
          d="M0 3 Q20 1 36 3 T75 3 Q93 1.5 119 3.5 T172 3 Q197 1 216 3 T261 3 Q281 1.4 302 3.5 T348 3 Q369 1.7 400 3.5"
          stroke={c.ink}
          strokeWidth={size.tabRule}
          fill="none"
        />
      </Svg>
      <View style={[styles.row, { marginLeft: safe.left, marginRight: safe.right }]}>
        {state.routes.map((route, i) => {
          const tab = tabs.find((item) => item.name === route.name);
          if (!tab) return null;
          const Icon = tab.icon;
          const active = i === state.index;
          const color = active ? c.ink : c.secondary;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={tab.title}
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!active && !event.defaultPrevented) navigateToTab(route.key);
              }}
            >
              <Icon color={color} size={size.icon} strokeWidth={size.stroke} />
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[type.tab, styles.label, active && type.active, { color }]}
              >
                {tab.title}
              </Text>
              <View style={styles.marker}>{active && <Squiggle />}</View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabLayout() {
  const c = usePaper();
  return (
    <Tabs
      tabBar={(props) => <PaperTabs {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.paper } }}
    >
      {tabs.map(({ name, title }) => (
        <Tabs.Screen key={name} name={name} options={{ title }} />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignSelf: 'center', width: '100%', maxWidth: size.content },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: size.touch,
    minHeight: size.touch,
    paddingVertical: space.sm,
  },
  label: { marginTop: space.xs },
  marker: { height: size.waveHeight, marginTop: space.xxs },
  pressed: { opacity: effect.pressed, transform: [{ scale: effect.pressScale }] },
});
