import { useState } from 'react';
import { router } from 'expo-router';
import { Exchange } from '@/components/Exchange';
import { SlipCardStack, DrumBalance } from '@/components/motion';
import { Action } from '@/components/paper/Controls';
import type { Slip } from '@/db/types';
import Stamp from 'lucide-react-native/icons/stamp';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { CapsuleButton, NumberText, Paper, Sheet, Squiggle, Sticker } from '@/components/paper';
import { Heading } from '@/components/paper/Journal';
import { CoinSketch, StampSketch } from '@/components/paper/Sketch';
import { useRows, useSummary } from '@/db/context';
import { usePaper } from '@/theme/theme';
import { size, space, type } from '@/theme/tokens';

export default function Desk() {
  const c = usePaper();
  const { intercepted, pending, cooling, vetoed, approved } = useSummary();
  const [paste, setPaste] = useState(false);
  const slips = useRows<Slip>("SELECT * FROM slips WHERE status='pending' ORDER BY created_ms DESC, id");
  const { width } = useWindowDimensions();
  const facts = [
    ['本人待批', pending],
    ['冷静中', cooling],
    ['已结案', approved + vetoed],
  ] as const;
  return (
    <View style={{ flex: 1, backgroundColor: c.paper }}>
      <Paper>
        <Heading
          title="批阅台"
          icon={Stamp}
          action={<Action label="粘贴微信口令" onPress={() => setPaste(true)} />}
        />
        <Sheet style={styles.sheet}>
          <View style={styles.total}>
            <View style={styles.figure}>
              <Text style={[type.caption, { color: c.secondary }]}>本月拦截总额</Text>
              <DrumBalance fen={intercepted} size={width <= size.compact ? 46 : 52} />
            </View>
            <CoinSketch />
          </View>
          <View style={[styles.strip, { borderTopColor: c.hairline }]}>
            {facts.map(([label, value], i) => (
              <View
                key={label}
                style={[
                  styles.fact,
                  {
                    borderLeftWidth: i ? size.line : 0,
                    borderLeftColor: c.hairline,
                  },
                ]}
              >
                <NumberText>{value}</NumberText>
                <Text style={[type.label, { color: c.secondary }]}>{label}</Text>
              </View>
            ))}
          </View>
        </Sheet>
        <Text style={[type.section, styles.section, { color: c.ink }]}>待批折子</Text>
        <SlipCardStack
          slips={slips}
          onOpen={(slip) => router.push({ pathname: '/chamber', params: { id: slip.id } })}
        />
        {slips.length === 0 && (
          <View style={styles.empty}>
            <StampSketch width={Math.min(width * 0.58, 234)} />
            <Sticker style={styles.note} tilt={-2.5}>
              <Text style={[type.note, { color: c.ink }]} numberOfLines={1} adjustsFontSizeToFit>
                钱包，准假一天。
              </Text>
              <Squiggle width={76} />
              <Text style={[type.aside, { color: c.secondary }]}>暂时没有待批折子</Text>
            </Sticker>
          </View>
        )}
      </Paper>
      <View style={{ alignSelf: 'center', minWidth: 208, paddingBottom: space.pad, paddingTop: space.sm }}>
        <CapsuleButton label="＋ 递折子" onPress={() => router.push('/new-slip')} />
      </View>
      {paste && <Exchange onClose={() => setPaste(false)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingBottom: space.head },
  total: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.gap,
    paddingHorizontal: space.pad,
    paddingTop: space.sm,
    paddingBottom: space.side,
  },
  figure: { flex: 1, gap: space.xs },
  strip: { flexDirection: 'row', borderTopWidth: size.line, paddingTop: space.head },
  fact: { flex: 1, alignItems: 'center', gap: space.xxs },
  section: { marginTop: space.section, marginHorizontal: space.side },
  empty: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: space.action },
  note: { alignItems: 'center', gap: space.sm, paddingHorizontal: space.wide, marginTop: -space.xs },
});
