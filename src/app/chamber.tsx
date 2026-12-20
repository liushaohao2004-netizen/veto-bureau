import { useEffect, useRef, useState } from 'react';
import { Keyboard, RefreshControl, View } from 'react-native';
import Stamp from 'lucide-react-native/icons/stamp';
import { router, useIsFocused, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { getRandomBytes } from 'expo-crypto';
import { useLedger, useRows } from '@/db/context';
import { useCloud } from '@/cloud/context';
import type { Decision } from '@/cloud/contracts';
import { markApprovalRead } from '@/db/cloud';
import { coolSlip, prepareRequest, reissueSlip, requestText, stampSlip } from '@/db/slips';
import { defaultSeal, type CustomComment, type Officer, type SealKey, type Slip } from '@/db/types';
import { chooseComment, officers } from '@/domain/officers';
import { usePaper } from '@/theme/theme';
import { size, space } from '@/theme/tokens';
import { CapsuleButton, Paper, Sheet } from '@/components/paper';
import { Heading } from '@/components/paper/Journal';
import {
  Action,
  Choices,
  Close,
  Copy,
  Dialog,
  Field,
  Notice,
  styles,
  useJob,
  userError,
} from '@/components/paper/Controls';
import { dateLabel, Petition } from '@/components/Product';
import { Exchange } from '@/components/Exchange';
import { FriendApprovalDialog } from '@/components/FriendPicker';
import { Verdict } from '@/components/Verdict';
import { SealCabinet } from '@/components/SealCabinet';
import { DrumBalance, PreviewSlide, sealNames, StampControls } from '@/components/motion';

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

function edit(id: string) {
  Keyboard.dismiss();
  router.push({ pathname: '/new-slip', params: { id } });
}

function SentSlip({ slip }: { slip: Slip }) {
  const c = usePaper();
  const { error, retry, configured } = useCloud();
  const { run, busy, message } = useJob();
  const queued = slip.sync_state === 'queued';
  const refresh = () => run(retry);
  return (
    <Paper modal refreshControl={configured ? (
      <RefreshControl refreshing={busy} onRefresh={refresh} tintColor={c.ink} colors={[c.sketchInk]} />
    ) : undefined}>
      <Heading
        title={queued ? '等待送达' : '等待好友批阅'}
        context={slip.friend_name ?? undefined}
        icon={Stamp}
        action={<Close onClose={leave} />}
      />
      <Sheet style={{ padding: space.side }}>
        <Petition slip={slip} />
      </Sheet>
      <View style={styles.group}>
        {!configured && <Copy muted>本机模式</Copy>}
        <Notice message={message || error} />
        {configured && <CapsuleButton
          label={busy ? '正在同步' : queued || error ? '重试同步' : '刷新批复'}
          disabled={busy}
          onPress={refresh}
        />}
      </View>
    </Paper>
  );
}

function RequestImage({ slip, onManual }: { slip: Slip; onManual: () => void }) {
  const db = useSQLiteContext();
  const { refresh } = useLedger();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (slip.request_id) return;
    let active = true;
    async function prepare() {
      try {
        await prepareRequest(db, slip.id, getRandomBytes(12));
        // Re-read the committed id and checksum before enabling share or receipt matching.
        if (active) await refresh();
      } catch (cause) {
        if (active) setError(userError(cause));
      }
    }
    void prepare();
    return () => { active = false; };
  }, [attempt, db, refresh, slip.id, slip.request_id]);

  if (!slip.request_id && !error) return <Copy muted style={styles.inset}>正在制图</Copy>;
  let text = '';
  let failure = error;
  if (slip.request_id) {
    try {
      text = requestText(slip);
    } catch (cause) {
      failure = userError(cause);
    }
  }
  if (!text) {
    return (
      <View style={styles.group}>
        <Notice message={failure} />
        {!slip.request_id && <CapsuleButton label="重新制图" onPress={() => {
          setError('');
          setAttempt(value => value + 1);
        }} />}
        <Action label="手动记下决定" onPress={onManual} />
      </View>
    );
  }
  return (
    <>
      <Verdict slip={slip} requestText={text} />
      <Exchange currentId={slip.id} requestText={text} onManual={onManual} />
    </>
  );
}

function Review({ slip, finish, holding, setHolding, returned, share }: {
  slip: Slip;
  finish: (value: Slip) => void;
  holding: boolean;
  setHolding: (holding: boolean) => void;
  returned: boolean;
  share: () => void;
}) {
  const db = useSQLiteContext();
  const c = usePaper();
  const { summary: s, refresh, lifetime, reply, setReply } = useLedger();
  const { run, busy, message, setMessage } = useJob();
  const { decide, configured } = useCloud();
  const [retryDecision, setRetryDecision] = useState<Decision>();
  const locked = busy || holding;
  usePreventRemove(holding || (busy && !!retryDecision));
  const guest = slip.origin === 'guest';
  const received = guest && !!slip.cloud_id;
  const own = slip.origin === 'own';
  const editable = own && slip.sync_state === null;
  const [officer, setOfficer] = useState<Officer>(slip.officer ?? s.officer);
  const [manual, setManual] = useState('');
  const [method, setMethod] = useState(slip.method);
  const receipt =
    own && method === 'remote' && reply && reply.requestId === slip.request_id && reply.requestCrc === slip.request_crc
      ? reply
      : null;
  const [override, setOverride] = useState<SealKey>();
  const seal = defaultSeal(override ?? s.seal, lifetime);
  const [panel, setPanel] = useState<'seal' | 'officer' | null>(null);
  const result = useRef<Slip | null>(null);
  const [credit, setCredit] = useState(0);
  const local = method === 'local';
  const remote = method === 'remote' && own && !receipt;
  const byHand = !local && !receipt && !remote;
  const history = useRows<Pick<Slip, 'status'>>(
    "SELECT status FROM slips WHERE origin='own' AND decided_ms IS NOT NULL ORDER BY decided_ms DESC LIMIT 10",
  );
  const previous = useRows<Pick<Slip, 'comment'>>(
    "SELECT comment FROM slips WHERE officer=? AND origin='own' AND decided_ms IS NOT NULL ORDER BY decided_ms DESC LIMIT 3",
    officer,
  );
  const custom = useRows<CustomComment>('SELECT * FROM custom_comments WHERE officer=? ORDER BY id', officer);
  let streak = 0;
  for (const item of history) {
    if (item.status !== history[0]?.status) break;
    streak += item.status === 'vetoed' ? 1 : -1;
  }
  const note = local
    ? chooseComment(
        slip,
        officer,
        previous.map((row) => row.comment ?? ''),
        streak,
        lifetime ? custom.map((row) => row.body) : [],
      )
    : receipt?.comment ?? manual;
  const context = received
    ? slip.friend_name + ' 的请示'
    : guest
    ? '好友请示'
    : !own
    ? '体验折'
    : method === 'face'
    ? '面对面'
    : receipt
    ? '批复待确认'
    : remote ? '发图问朋友' : sealNames[seal];
  const dismiss = () => setPanel(null);

  const petition = <Petition slip={slip} privateView={guest || method === 'face'} />;

  return (
    <Paper modal key={remote ? 'request' : 'review'}>
      <Heading
        title={remote ? '消费请示图' : received || (!guest && method !== 'face') ? '盖章法庭' : '请你盖章'}
        icon={Stamp}
        context={context}
        action={
          <View style={styles.line}>
            {editable && <Action label="编辑" disabled={locked} onPress={() => edit(slip.id)} />}
            <Close onClose={() => { if (!locked) leave(); }} />
          </View>
        }
      />
      {returned && (
        <View style={styles.inset}>
          <Notice message="未送达，已转回本机" />
        </View>
      )}
      {remote && <RequestImage
        key={slip.request_id}
        slip={slip}
        onManual={() => {
          Keyboard.dismiss();
          setMethod('proxy');
        }}
      />}
      <View
        style={[styles.wrap, styles.inset, {
          marginTop: remote || returned ? space.xs : -space.pad, marginBottom: space.sm,
          justifyContent: remote ? 'space-evenly' : 'space-between',
        }]}
      >
        {!remote && <Action
          icon={<Stamp color={c.ink} size={size.icon} strokeWidth={size.stroke} />}
          label="换章"
          underline
          disabled={locked}
          onPress={() => {
            Keyboard.dismiss();
            setPanel('seal');
          }}
        />}
        {editable && <Action label="请好友帮批" disabled={locked} onPress={share} />}
        {editable && method !== 'face' && (
          <Action
            label="放入冷静柜"
            disabled={locked}
            onPress={() =>
              run(async () => {
                await coolSlip(db, slip.id);
                setReply(null);
                await refresh();
                leave();
              })
            }
          />
        )}
        {!own && local && (
          <Action label="换审批官" disabled={locked} onPress={() => setPanel('officer')} />
        )}
      </View>
      {!remote && (
        <>
          <StampControls
            petition={petition}
            seal={seal}
            proxy={method === 'proxy'}
            credit={own}
            muted={!!s.muted}
            vetoOnly={receipt?.decision === 'vetoed'}
            approveOnly={receipt?.decision === 'approved'}
            disabled={busy || (received && !configured)}
            onBusyChange={(flag) => {
              if (flag) Keyboard.dismiss();
              setHolding(flag);
            }}
            onCommit={async (decision, angle) => {
              if (received) {
                setMessage('回传中');
                setRetryDecision(undefined);
                const ruling = {
                  decision,
                  comment: note.trim(),
                  seal,
                  angle_deg: angle,
                  decided_ms: Date.now(),
                };
                result.current = await decide(slip, ruling).catch(error => {
                  setMessage(userError(error));
                  setRetryDecision(ruling);
                  throw error;
                });
                return;
              }
              if (receipt && decision !== receipt.decision) throw new Error('批复不一致');
              result.current = await stampSlip(db, slip.id, {
                decision,
                angle,
                seal,
                comment: note,
                method,
                pro: lifetime,
                officer: local ? officer : null,
                request_id: receipt?.requestId,
                request_crc: receipt?.requestCrc,
              });
            }}
            onError={(error) => {
              setMessage(userError(error));
              void db
                .getFirstAsync<Slip>('SELECT * FROM slips WHERE id=?', slip.id)
                .then((row) => {
                  if (row && row.status !== 'pending') finish(row);
                })
                .catch(() => setMessage('请重开折子'));
            }}
            onCredit={() => setCredit(slip.price_fen)}
            onPreview={() => {
              if (result.current) {
                setReply(null);
                finish(result.current);
                void refresh();
              }
            }}
          >
            <Copy role="label" muted>
              {local
                ? officers[officer] + '批注'
                : receipt
                ? '朋友批复 · ' + (receipt.decision === 'vetoed' ? '驳回' : '准奏')
                : method === 'proxy'
                ? '手动记录'
                : '亲笔批语'}
            </Copy>
            {byHand ? (
              <Field
                label={method === 'proxy' ? '对方原话 · 选填' : '留言'}
                value={manual}
                editable={!locked}
                onChangeText={value => {
                  setManual(value);
                  setRetryDecision(undefined);
                }}
                placeholder={method === 'proxy' ? '微信好友批复' : '已阅'}
              />
            ) : (
              <Copy role="note">{note || '已阅。'}</Copy>
            )}
          </StampControls>
          <View style={[styles.inset, { marginTop: space.gap }]}>
            {received && !configured && <Copy role="caption" muted>本机模式</Copy>}
            {own && method !== 'face' && (
              <View style={[styles.wrap, { justifyContent: 'space-between' }]}>
                <Copy role="caption" muted>
                  本月拦截
                </Copy>
                <View style={{ width: 145 }}>
                  <DrumBalance fen={s.intercepted + credit} size={21} />
                </View>
                {local && (
                  <Action label="换审批官" underline disabled={locked} onPress={() => setPanel('officer')} />
                )}
              </View>
            )}
            {own && method === 'face' && credit > 0 && (
              <View style={styles.line}>
                <Copy role="caption" muted>
                  本笔存下
                </Copy>
                <View style={{ width: 145 }}>
                  <DrumBalance fen={credit} size={21} />
                </View>
              </View>
            )}
            {receipt && <Action label="暂不采纳" disabled={locked} onPress={() => setReply(null)} />}
            {method === 'proxy' && (
              <Action label="返回请示图" disabled={locked} onPress={() => {
                Keyboard.dismiss();
                setMethod('remote');
              }} />
            )}
          </View>
        </>
      )}
      <Notice message={message} />
      {retryDecision && retryDecision.seal === seal && !holding && (
        <View style={styles.inset}>
          <CapsuleButton
            label={busy ? '回传中' : retryDecision.decision === 'vetoed' ? '重发驳回' : '重发准奏'}
            disabled={busy}
            onPress={() => run(async () => finish(await decide(slip, retryDecision)))}
          />
        </View>
      )}
      {panel === 'officer' && (
        <Dialog title="请谁来批" onClose={dismiss}>
          <Choices
            options={officers}
            value={officer}
            onChange={(next) => {
              setOfficer(next);
              dismiss();
            }}
          />
        </Dialog>
      )}
      {panel === 'seal' && (
        <SealCabinet
          scope="slip"
          value={seal}
          onClose={dismiss}
          onSelect={next => {
            setRetryDecision(undefined);
            setOverride(next);
            dismiss();
          }}
        />
      )}
    </Paper>
  );
}

export default function Chamber() {
  const db = useSQLiteContext();
  const focused = useIsFocused();
  const { profile } = useCloud();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { summary, refresh, reply, setReply } = useLedger();
  const [slip, setSlip] = useState<Slip | null>();
  const [opened, setOpened] = useState(false);
  const [holding, setHolding] = useState(false);
  const [returnedId, setReturnedId] = useState<string>();
  const [sharing, setSharing] = useState<string>();
  const { run, busy, message } = useJob();
  usePreventRemove(busy);
  const cooling = slip?.status === 'cooling';
  const inFlight = slip?.status === 'pending' && !!slip.sync_state;
  useEffect(() => {
    // Refresh edited rows on return, but don't replace the stage mid-stamp.
    if (!focused || holding) return;
    let alive = true;
    db.getFirstAsync<Slip>('SELECT * FROM slips WHERE id=?', id ?? '')
      .then((row) => {
        if (!alive) return;
        if (inFlight && row && row.status !== 'pending') setOpened(true);
        if (inFlight && row?.status === 'pending' && !row.sync_state) setReturnedId(row.id);
        setSlip(row);
      })
      .catch(() => {
        if (alive) setSlip(null);
      });
    return () => {
      alive = false;
    };
  }, [db, id, cooling, summary, reply, focused, inFlight, holding]);
  const wrongAccount = slip?.origin === 'guest' && !!slip.cloud_id && slip.cloud_user_id !== profile?.user_id;
  const unread = inFlight && !wrongAccount && slip.id === id && slip.origin === 'guest' && slip.read_ms === null;
  useEffect(() => {
    if (unread) void markApprovalRead(db, id).catch(() => {});
  }, [db, id, unread]);
  useEffect(() => () => setReply(null), [setReply]);
  if (!slip || slip.id !== id || wrongAccount)
    return (
      <Paper modal>
        <Heading
          title={slip === null || wrongAccount ? '未找到折子' : '正在开卷'}
          icon={Stamp}
          action={<Close onClose={leave} />}
        />
      </Paper>
    );
  if (inFlight && slip.origin === 'own') return <SentSlip slip={slip} />;
  const editable = slip.origin === 'own' && slip.sync_state === null && (cooling || slip.status === 'pending');
  const share = () => {
    Keyboard.dismiss();
    setSharing(slip.id);
  };
  const picker = editable && sharing === slip.id && (
    <FriendApprovalDialog
      slip={slip}
      onClose={() => setSharing(undefined)}
      onSent={queued => {
        setSharing(undefined);
        setReply(null);
        setSlip(queued);
      }}
    />
  );
  if (slip.status === 'pending')
    return (
      <>
        <Review
          key={slip.id}
          slip={slip}
          holding={holding}
          setHolding={setHolding}
          returned={returnedId === slip.id}
          share={share}
          finish={(next) => {
            setOpened(true);
            setSlip(next);
          }}
        />
        {picker}
      </>
    );
  const content = (
    <Paper modal>
      <Heading
        title={cooling ? '冷静柜中' : '红头批复单'}
        icon={Stamp}
        action={<Close onClose={() => { if (!busy) leave(); }} />}
      />
      {cooling ? (
        <>
          <Sheet style={{ padding: space.side }}>
            <Petition slip={slip} />
          </Sheet>
          <View style={styles.group}>
            <Copy role="section">{dateLabel(slip.due_ms!)} 出柜</Copy>
            {editable && (
              <>
                <CapsuleButton
                  label="重新放回待批"
                  disabled={busy}
                  onPress={() => run(async () => {
                    const pending = await reissueSlip(db, slip.id);
                    setSlip(pending);
                    await refresh();
                  })}
                />
                <View style={[styles.wrap, { justifyContent: 'space-around' }]}>
                  <Action label="请好友帮批" underline disabled={busy} onPress={share} />
                  <Action label="编辑折子" disabled={busy} onPress={() => edit(slip.id)} />
                </View>
                <Notice message={message} />
              </>
            )}
          </View>
          {picker}
        </>
      ) : (
        <>
          <Verdict slip={slip} />
          <View style={styles.group}>
            <Copy role="section">原折留底</Copy>
            <Petition slip={slip} privateView={slip.origin === 'guest' || slip.method === 'face'} />
            {!!slip.comment && <Copy>批语 · {slip.comment}</Copy>}
          </View>
        </>
      )}
    </Paper>
  );
  return opened ? <PreviewSlide>{content}</PreviewSlide> : content;
}
