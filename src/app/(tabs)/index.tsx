import { useState } from 'react';
import { router, useNavigation } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Exchange } from '@/components/Exchange';
import { ApprovalList, type ApprovalRow } from '@/components/ApprovalList';
import { SlipCardStack, DrumBalance } from '@/components/motion';
import type { DeskSlip } from '@/components/motion/SlipCardStack';
import { Action, Copy, Dialog, MenuRow, Notice, styles as controls, useJob } from '@/components/paper/Controls';
import { useCloud } from '@/cloud/context';
import { pendingRows, type PendingSlip } from '@/db/archive';
import type { Slip } from '@/db/types';
import Stamp from 'lucide-react-native/icons/stamp';
import CircleHelp from 'lucide-react-native/icons/circle-help';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import UsersRound from 'lucide-react-native/icons/users-round';
import MailOpen from 'lucide-react-native/icons/mail-open';
import ScanQrCode from 'lucide-react-native/icons/scan-qr-code';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { CapsuleButton, NumberText, Paper, Sheet, Squiggle, Sticker } from '@/components/paper';
import { Heading, money } from '@/components/paper/Journal';
import { CoinSketch, StampSketch } from '@/components/paper/Sketch';
import { useRows, useSummary } from '@/db/context';
import { usePaper } from '@/theme/theme';
import { effect, radius, size, space, type } from '@/theme/tokens';

export default function Desk() {
  const c = usePaper();
  const db = useSQLiteContext();
  const navigation = useNavigation();
  const { intercepted, pending, cooling, vetoed, approved } = useSummary();
  const { incoming, profile, configured } = useCloud();
  const [exchange, setExchange] = useState(false);
  const [showInbox, setShowInbox] = useState(false);
  const [choices, setChoices] = useState<PendingSlip[]>([]);
  const { run, message } = useJob();
  const slips = useRows<DeskSlip>(
    `SELECT id,origin,title,price_fen,hourly_fen,reason,image_path,category,created_ms,sync_state,friend_name
       FROM slips WHERE status='pending' AND (origin!='guest' OR cloud_id IS NULL)
      ORDER BY created_ms DESC, id`,
  );
  const inbox = useRows<ApprovalRow & Pick<Slip, 'cloud_user_id'>>(
    `SELECT id, title, friend_name, status, read_ms, cloud_user_id FROM slips
     WHERE origin='guest' AND status='pending' AND cloud_user_id=?
     ORDER BY read_ms ASC, created_ms DESC, id`,
    profile?.user_id ?? null,
  ).filter(row => row.cloud_user_id === profile?.user_id);
  const next = inbox[0];
  const unread = inbox.filter(row => row.read_ms === null).length;
  const { width } = useWindowDimensions();
  const open = ({ id }: Pick<Slip, 'id'>) => router.push({ pathname: '/chamber', params: { id } });
  function seePending() {
    return run(async () => {
      // The stack can still contain the previous visit's rows while the tab regains focus.
      const rows = await db.getAllAsync<PendingSlip>(pendingRows);
      if (!navigation.isFocused()) return;
      if (!rows.length) router.push('/new-slip');
      else if (rows.length === 1) open(rows[0]!);
      else setChoices(rows);
    });
  }
  function seeArchive(filter: 'all' | 'cooling') {
    router.navigate({ pathname: '/(tabs)/archive', params: { filter, ts: String(Date.now()) } });
  }
  const facts = [
    ['待批', pending, seePending],
    ['冷静中', cooling, () => seeArchive('cooling')],
    ['已结案', approved + vetoed, () => seeArchive('all')],
  ] as const;
  return (
    <View style={{ flex: 1, backgroundColor: c.paper }}>
      <Paper>
        <Heading
          title="批阅台"
          icon={Stamp}
          action={
            <View style={controls.line}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="使用说明"
                onPress={() => router.push('/guide')}
                style={({ pressed }) => [controls.action, pressed && controls.press]}
              >
                <CircleHelp color={c.secondary} size={size.icon} strokeWidth={size.stroke} />
              </Pressable>
              <Action
                label={configured && incoming.length ? '好友 ' + incoming.length : '好友'}
                icon={<UsersRound color={c.ink} size={size.icon} strokeWidth={size.stroke} />}
                onPress={() => router.push('/friends')}
              />
            </View>
          }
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
            {facts.map(([label, value, onPress], i) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                accessibilityLabel={label + ' ' + value + ' 张'}
                onPress={onPress}
                style={({ pressed }) => [
                  styles.fact,
                  {
                    borderLeftWidth: i ? size.line : 0,
                    borderLeftColor: c.hairline,
                  },
                  pressed && controls.press,
                ]}
              >
                <NumberText>{value}</NumberText>
                <View style={styles.factLabel}>
                  <Text style={[type.label, { color: c.secondary }]}>{label}</Text>
                  <ChevronRight size={space.head} color={c.secondary} strokeWidth={size.stroke} />
                </View>
              </Pressable>
            ))}
          </View>
          <Notice message={message} />
        </Sheet>
        {!!next && (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="打开盖章法庭"
            onPress={() => open(next)}
            style={({ pressed }) => [styles.inbox, pressed && { opacity: effect.pressed }]}
          >
            <Sticker tilt={-1} style={styles.letter}>
              {width > 360 && <View style={[styles.postmark, { backgroundColor: c.butter }]}>
                <MailOpen color={c.sketchInk} size={size.icon} strokeWidth={size.stroke} />
              </View>}
              <View style={{ flex: 1, gap: space.xxs }}>
                <Copy role="row">好友来折 · {inbox.length} 张</Copy>
                <Text numberOfLines={1} style={[type.aside, { color: c.secondary }]}>
                  {next.friend_name} · {next.title}
                </Text>
              </View>
              <View style={{ alignItems: 'center', gap: space.xxs }}>
                <Copy role="caption" muted>{unread ? unread + ' 未读' : '已读'}</Copy>
                <Copy role="row">去盖章</Copy>
                <Squiggle width={size.touch} />
              </View>
            </Sticker>
          </Pressable>
        )}
        {inbox.length > 1 && (
          <Action
            label="全部来折"
            style={{ alignSelf: 'flex-end', marginRight: space.side }}
            onPress={() => setShowInbox(true)}
          />
        )}
        <View style={styles.section}>
          <Text style={[type.section, { color: c.ink }]}>待批折子</Text>
          <Action
            label="识图收折"
            icon={<ScanQrCode color={c.ink} size={size.icon} strokeWidth={size.stroke} />}
            onPress={() => setExchange(true)}
          />
        </View>
        <SlipCardStack slips={slips} onOpen={open} />
        {slips.length === 0 && next ? (
          <Copy muted style={{ marginHorizontal: space.side }}>暂无待批</Copy>
        ) : slips.length === 0 && (
          <View style={styles.empty}>
            <StampSketch width={Math.min(width * 0.58, 234)} />
            <Sticker style={styles.note} tilt={-2.5}>
              <Text style={[type.note, { color: c.ink }]} numberOfLines={1} adjustsFontSizeToFit>
                暂无待批
              </Text>
              <Squiggle width={76} />
            </Sticker>
          </View>
        )}
      </Paper>
      <View style={{ alignSelf: 'center', minWidth: 208, paddingBottom: space.pad, paddingTop: space.sm }}>
        <CapsuleButton label="递折子" onPress={() => router.push('/new-slip')} />
      </View>
      {exchange && <Exchange onClose={() => setExchange(false)} />}
      {!!choices.length && (
        <Dialog title="待批折子" onClose={() => setChoices([])}>
          {choices.map(row => (
            <MenuRow key={row.id} label={row.title} value={money(row.price_fen)} onPress={() => {
              setChoices([]);
              open(row);
            }} />
          ))}
        </Dialog>
      )}
      {showInbox && !!inbox.length && (
        <ApprovalList title="待我审批" rows={inbox} onClose={() => setShowInbox(false)} />
      )}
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
  fact: { flex: 1, minHeight: size.touch, alignItems: 'center', gap: space.xxs },
  factLabel: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  inbox: { marginTop: space.side },
  letter: { flexDirection: 'row', alignItems: 'center', gap: space.gap },
  postmark: {
    width: size.emblem,
    height: size.emblem,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: {
    marginTop: space.pad,
    marginHorizontal: space.side,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  empty: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: space.action },
  note: { alignItems: 'center', gap: space.sm, paddingHorizontal: space.wide, marginTop: -space.xs },
});
