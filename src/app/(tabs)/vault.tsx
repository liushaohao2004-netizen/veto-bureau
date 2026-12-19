import { useState } from 'react';
import { View, Pressable, Text } from 'react-native';
import PiggyBank from 'lucide-react-native/icons/piggy-bank';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useLedger, useRows } from '@/db/context';
import type { Vault, Slip } from '@/db/types';
import { selectVault, createVault, archiveVault } from '@/db/slips';
import { usePaper } from '@/theme/theme';
import { size, space, type } from '@/theme/tokens';
import { Heading, money } from '@/components/paper/Journal';
import { CoinSketch } from '@/components/paper/Sketch';
import { CapsuleButton, NumberText, Paper, Sheet, Sticker } from '@/components/paper';
import { Action, Copy, Dialog, MenuRow, Notice, styles, useJob } from '@/components/paper/Controls';
import { DrumBalance } from '@/components/motion';
import { dateLabel } from '@/components/Product';
import { Membership } from '@/components/Membership';
import { VaultEditor } from '@/components/Editors';

function Ruler({ progress }: { progress: number }) {
  const c = usePaper();
  const ratio = Math.min(1, progress);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.floor(ratio * 100) }}
    >
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          marginBottom: space.xs,
        }}
      >
        {Array.from({ length: 41 }, (_, i) => (
          <View
            key={i}
            style={{
              width: i % 10 === 0 ? 2 : 1,
              height: i % 10 === 0 ? 16 : i % 5 === 0 ? 11 : 6,
              backgroundColor: i <= ratio * 40 ? c.green : c.faint,
            }}
          />
        ))}
      </View>
      <View style={{ height: size.ruler, backgroundColor: c.hairline }}>
        <View style={{ width: `${ratio * 100}%`, height: size.ruler, backgroundColor: c.green }} />
      </View>
    </View>
  );
}

export default function VaultScreen() {
  const c = usePaper();
  const db = useSQLiteContext();
  const { summary: s, refresh, lifetime } = useLedger();
  const [dialog, setDialog] = useState<'choose' | 'add' | 'archive' | 'member' | null>(null);
  const [limit, setLimit] = useState(16);
  const { run, busy, message, setMessage } = useJob();
  const vaults = useRows<Vault & { total: number }>(`SELECT v.*, COALESCE(SUM(s.price_fen),0) AS total
    FROM vaults v LEFT JOIN savings s ON v.id=s.vault_id GROUP BY v.id ORDER BY v.created_ms DESC`);
  const active = vaults.filter((item) => !item.archived_ms);
  const entries = useRows<Pick<Slip, 'id' | 'title' | 'price_fen' | 'decided_ms'>>(
    `SELECT id,title,price_fen,decided_ms FROM slips
      WHERE origin='own' AND status='vetoed' AND vault_id=? ORDER BY decided_ms DESC,id LIMIT ?`,
    s.active_vault_id,
    limit + 1,
  );
  const goal = s.goal ?? 0;
  const progress = goal ? s.saved / goal : 0;
  function close() {
    setDialog(null);
    setMessage('');
  }
  async function done() {
    await refresh();
    setLimit(16);
    close();
  }
  return (
    <Paper>
      <Heading
        icon={PiggyBank}
        title="心愿罐"
        action={<Action label="管理心愿" onPress={() => setDialog('choose')} />}
      />
      <Sheet style={{ padding: space.side, gap: space.gap }}>
        <View style={styles.line}>
          <View style={{ flex: 1 }}>
            <Copy role="section">{s.vault_name}</Copy>
            <DrumBalance fen={s.saved} size={44} />
          </View>
          <CoinSketch />
        </View>
        <Ruler progress={progress} />
        <View style={[styles.line, { justifyContent: 'space-between' }]}>
          <Copy role="aside" muted>
            目标 {money(goal)}
          </Copy>
          <Copy role="row">{progress >= 1 ? '心愿达成' : '还差 ' + money(goal - s.saved)}</Copy>
        </View>
      </Sheet>
      <View style={styles.group}>
        <Copy role="section">驳回入账</Copy>
        {!entries.length && <Copy muted>下一笔忍住没花的钱，就贴在这里。</Copy>}
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            rowGap: space.side,
            marginTop: space.sm,
          }}
        >
          {entries.slice(0, limit).map((item, i) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              style={({ pressed }) => [{ width: '47.5%' }, pressed && styles.press]}
              onPress={() => router.push({ pathname: '/chamber', params: { id: item.id } })}
            >
              <Sticker
                tilt={[-2.5, 1.5, 2, -3][i % 4]}
                style={{ marginHorizontal: 0, gap: space.sm, padding: space.head }}
              >
                <Text numberOfLines={1} style={[type.row, { color: c.ink }]}>
                  {item.title}
                </Text>
                <NumberText style={{ color: c.green }}>＋{money(item.price_fen)}</NumberText>
                <Copy role="label" muted>
                  {dateLabel(item.decided_ms!).split(' ')[0]}
                </Copy>
              </Sticker>
            </Pressable>
          ))}
        </View>
        {entries.length > limit && <Action label="再翻一页" onPress={() => setLimit(limit + 16)} />}
      </View>
      {dialog === 'choose' && (
        <Dialog title="我的心愿" onClose={close}>
          {active.map((item) => (
            <MenuRow
              key={item.id}
              label={item.name}
              value={item.id === s.active_vault_id ? '当前心愿' : money(item.total)}
              disabled={item.id === s.active_vault_id || busy}
              onPress={() =>
                lifetime
                  ? run(async () => {
                      await selectVault(db, item.id, lifetime);
                      await done();
                    })
                  : setDialog('member')
              }
            />
          ))}
          <MenuRow
            label="新建心愿罐"
            value={lifetime ? undefined : '正式编制'}
            onPress={() => setDialog(lifetime ? 'add' : 'member')}
          />
          {active.length > 1 && lifetime && (
            <Action label="归档当前心愿" onPress={() => setDialog('archive')} />
          )}
          {vaults
            .filter((item) => item.archived_ms)
            .map((item) => (
              <Copy muted key={item.id}>
                已归档 · {item.name} {money(item.total)}
              </Copy>
            ))}
          <Notice message={message} />
        </Dialog>
      )}
      {dialog === 'archive' && (
        <Dialog title="归档这个心愿？" onClose={close}>
          <Copy>「{s.vault_name}」会保留已有记录，已递交的折子仍计入原罐。归档后不能再选它递新折子。</Copy>
          <Notice message={message} />
          <CapsuleButton
            label="确认归档"
            disabled={busy || active.length < 2}
            onPress={() =>
              run(async () => {
                await archiveVault(db, s.active_vault_id!);
                await done();
              })
            }
          />
        </Dialog>
      )}
      {dialog === 'add' && (
        <Dialog title="再许一个愿" onClose={close}>
          <VaultEditor
            save={async (name, fen) => {
              await createVault(db, name, fen, lifetime);
              await done();
            }}
          />
        </Dialog>
      )}
      {dialog === 'member' && <Membership onClose={close} />}
    </Paper>
  );
}
