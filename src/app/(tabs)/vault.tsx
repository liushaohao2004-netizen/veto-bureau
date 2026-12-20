import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import PiggyBank from 'lucide-react-native/icons/piggy-bank';
import Check from 'lucide-react-native/icons/check';
import { useLedger, useRows } from '@/db/context';
import { archiveVault, createVault, reassignSlipVault, selectVault, updateVault } from '@/db/slips';
import { vaultBalances, type VaultBalance, type VaultEntry } from '@/db/vaults';
import { usePaper } from '@/theme/theme';
import { radius, size, space, type } from '@/theme/tokens';
import { Heading, money } from '@/components/paper/Journal';
import { CapsuleButton, Paper } from '@/components/paper';
import { Action, Copy, Dialog, MenuRow, Notice, styles, useJob } from '@/components/paper/Controls';
import { Membership } from '@/components/Membership';
import { VaultEditor } from '@/components/Editors';
import { VaultCarousel } from '@/components/VaultCarousel';
import { VaultEntries } from '@/components/VaultEntries';

type Panel = 'choose' | 'add' | 'member'
  | { kind: 'archive'; vault: VaultBalance }
  | { kind: 'edit'; vault: VaultBalance; fromList: boolean }
  | { kind: 'move'; entry: VaultEntry };

function VaultLabel({ vault, isDefault }: { vault: VaultBalance; isDefault?: boolean }) {
  return (
    <View style={{ flex: 1, gap: space.xs }}>
      <Copy role="row">{vault.name}</Copy>
      <Copy role="caption" muted>
        {isDefault && '默认 · '}{money(vault.total)} / {money(vault.target_fen)}
      </Copy>
    </View>
  );
}

export default function VaultScreen() {
  const c = usePaper();
  const db = useSQLiteContext();
  const { summary, refresh, lifetime } = useLedger();
  const { run, busy, message, setMessage } = useJob();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [viewId, setViewId] = useState<string>();
  const [all, setAll] = useState(false);
  const [feedback, setFeedback] = useState('');
  const vaults = useRows<VaultBalance>(vaultBalances);
  const active = vaults.filter(v => v.archived_ms === null);
  const defaultId = summary.active_vault_id;
  const current = active.find(v => v.id === viewId) ?? active.find(v => v.id === defaultId) ?? active[0];
  const detail = typeof panel === 'object' ? panel : null;
  const edit = detail?.kind === 'edit' ? detail : null;

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 1900);
    return () => clearTimeout(timer);
  }, [feedback]);

  function show(next: Panel | null) {
    setMessage('');
    setFeedback('');
    setPanel(next);
  }
  function close() {
    if (!busy) show(edit?.fromList ? 'choose' : null);
  }
  function view(id?: string) {
    setViewId(id);
    setAll(false);
  }
  function create() {
    show(lifetime ? 'add' : 'member');
  }
  function makeDefault(vault: VaultBalance) {
    void run(async () => {
      await selectVault(db, vault.id, lifetime);
      await refresh();
      view(vault.id);
      setPanel(null);
      setFeedback('已设为默认');
    });
  }
  function move(entry: VaultEntry, target: VaultBalance) {
    void run(async () => {
      await reassignSlipVault(db, entry.id, target.id);
      await refresh();
      setPanel(null);
      setFeedback('已转入「' + target.name + '」');
    });
  }
  const addRow = (
    <MenuRow label="新建心愿罐" disabled={busy} value={lifetime ? undefined : '正式编制'} onPress={create} />
  );

  return (
    <View style={{ flex: 1 }}>
      <Paper>
        <Heading icon={PiggyBank} title="心愿罐"
          action={<Action label="我的心愿" disabled={busy} onPress={() => show('choose')} />} />
        {current && (
          <>
            <VaultCarousel
              active={active} selectedId={current.id} defaultId={defaultId} busy={busy}
              onView={view} onCreate={create} onDefault={lifetime ? makeDefault : undefined}
              onEdit={vault => show({ kind: 'edit', vault, fromList: false })}
            />
            {!panel && <Notice message={message} />}
            <VaultEntries
              key={all ? 'all' : 'vault-' + current.id}
              vaultId={current.id} all={all} onFilter={setAll}
              onMove={entry => show({ kind: 'move', entry })}
            />
          </>
        )}
      </Paper>
      {!!feedback && (
        <View pointerEvents="none" style={[local.feedback, { backgroundColor: c.ink }]}>
          <Text accessibilityLiveRegion="polite" numberOfLines={2} style={[type.aside, { color: c.paper }]}>
            {feedback}
          </Text>
        </View>
      )}
      {detail?.kind === 'move' && (
        <Dialog title="改记心愿罐" onClose={close}>
          {detail.entry.archived_ms !== null && <Copy muted>{detail.entry.vault_name} · 已归档</Copy>}
          {active.map(vault => {
            const checked = vault.id === detail.entry.vault_id;
            return (
              <Pressable key={vault.id} accessibilityRole="radio"
                accessibilityState={{ checked, disabled: busy || checked }}
                disabled={busy || checked}
                style={({ pressed }) => [styles.menu, { borderBottomColor: c.hairline }, pressed && styles.press]}
                onPress={() => move(detail.entry, vault)}>
                <VaultLabel vault={vault} />
                {checked && <Check color={c.ink} size={size.icon} strokeWidth={size.stroke} />}
              </Pressable>
            );
          })}
          {active.length === 1 && addRow}
          <Notice message={message} />
        </Dialog>
      )}
      {panel === 'choose' && (
        <Dialog title="我的心愿" onClose={close}>
          {active.map(vault => (
            <View key={vault.id} style={[styles.menu, { borderBottomColor: c.hairline }]}>
              <VaultLabel vault={vault} isDefault={vault.id === defaultId} />
              <Action label="编辑" disabled={busy} onPress={() => show({ kind: 'edit', vault, fromList: true })} />
              {vault.id !== defaultId && (
                <Action label="设为默认" disabled={busy} underline
                  onPress={() => lifetime ? makeDefault(vault) : show('member')} />
              )}
            </View>
          ))}
          {addRow}
          {active.length > 1 && lifetime && current && (
            <Action label="归档当前心愿" disabled={busy} onPress={() => show({ kind: 'archive', vault: current })} />
          )}
          {vaults.filter(item => item.archived_ms !== null).map(item => (
            <Copy muted key={item.id}>已归档 · {item.name} {money(item.total)}</Copy>
          ))}
          <Notice message={message} />
        </Dialog>
      )}
      {detail?.kind === 'archive' && (
        <Dialog title="归档这个心愿？" onClose={close}>
          <Copy role="row">{detail.vault.name}</Copy>
          <Copy>归档后无法恢复。</Copy>
          <Notice message={message} />
          <CapsuleButton label="确认归档" disabled={busy || active.length < 2}
            onPress={() => run(async () => {
              await archiveVault(db, detail.vault.id);
              await refresh();
              view();
              setPanel(null);
            })}
          />
        </Dialog>
      )}
      {(panel === 'add' || edit) && (
        <Dialog title={edit ? '编辑心愿' : '新建心愿罐'} onClose={close}>
          <VaultEditor
            initial={edit?.vault}
            save={async (name, fen) => {
              if (edit) await updateVault(db, edit.vault.id, name, fen);
              else {
                const created = await createVault(db, name, fen, lifetime);
                view(created.id);
              }
              await refresh();
              close();
            }}
          />
        </Dialog>
      )}
      {panel === 'member' && <Membership onClose={close} />}
    </View>
  );
}

const local = StyleSheet.create({
  feedback: {
    position: 'absolute', bottom: space.side, alignSelf: 'center', maxWidth: '88%',
    paddingHorizontal: space.side, paddingVertical: space.inset, borderRadius: radius.note,
  },
});
