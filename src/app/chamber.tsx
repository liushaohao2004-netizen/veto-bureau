import { useEffect, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';
import Stamp from 'lucide-react-native/icons/stamp';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { getRandomBytes } from 'expo-crypto';
import { useLedger, useRows } from '@/db/context';
import { coolSlip, prepareRequest, stampSlip } from '@/db/slips';
import type { CustomComment, Officer, SealKey, Slip } from '@/db/types';
import { chooseComment, officers } from '@/domain/officers';
import { usePaper } from '@/theme/theme';
import { size, space } from '@/theme/tokens';
import { Paper, Sheet } from '@/components/paper';
import { Heading } from '@/components/paper/Journal';
import {
  Action,
  Choices,
  Close,
  Copy,
  Dialog,
  Field,
  MenuRow,
  Notice,
  styles,
  useJob,
  userError,
} from '@/components/paper/Controls';
import { dateLabel, Petition } from '@/components/Product';
import { Exchange, SendCode } from '@/components/Exchange';
import { Verdict } from '@/components/Verdict';
import { SealCabinet } from '@/components/SealCabinet';
import { DrumBalance, PreviewSlide, sealNames, StampControls } from '@/components/motion';

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

function Review({ slip, finish }: { slip: Slip; finish: (value: Slip) => void }) {
  const db = useSQLiteContext();
  const c = usePaper();
  const { summary: s, refresh, lifetime, reply, setReply } = useLedger();
  const { run, busy, message, setMessage } = useJob();
  const [holding, setHolding] = useState(false);
  const locked = busy || holding;
  usePreventRemove(holding);
  const guest = slip.origin === 'guest';
  const own = slip.origin === 'own';
  const [officer, setOfficer] = useState<Officer>(slip.officer ?? s.officer);
  const [manual, setManual] = useState('');
  const [method, setMethod] = useState(slip.method);
  const receipt =
    own && method === 'remote' && reply && slip.request_id && reply.requestId === slip.request_id
      ? reply
      : null;
  const [override, setOverride] = useState<SealKey>();
  const seal = lifetime ? override ?? s.seal : 'standard';
  const [panel, setPanel] = useState<'paste' | 'picture' | 'seal' | 'officer' | null>(null);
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
  const context = guest
    ? '好友请示 · 不计入你的账本'
    : !own
    ? '体验折 · 不计入账本'
    : method === 'face'
    ? '请把手机递给对方'
    : receipt
    ? '请核对批复，再长按确认'
    : '剁手审批局';
  const dismiss = () => setPanel(null);

  if (panel === 'picture')
    return (
      <Paper modal>
        <Heading title="请示图" icon={Stamp} action={<Close onClose={dismiss} />} />
        <Verdict slip={slip} />
      </Paper>
    );

  const petition = <Petition slip={slip} privateView={guest || method === 'face'} />;

  return (
    <Paper modal>
      <Heading
        title={guest || method === 'face' ? '请你盖章' : '盖章法庭'}
        icon={Stamp}
        context={context}
        action={
          <Close
            onClose={() => {
              if (!locked) leave();
            }}
          />
        }
      />
      <View
        style={[styles.wrap, styles.inset, {
          marginTop: -space.pad, marginBottom: space.sm, justifyContent: 'space-between',
        }]}
      >
        <Action
          icon={<Stamp color={c.ink} size={size.icon} strokeWidth={size.stroke} />}
          label={'换章 · ' + sealNames[seal]}
          underline
          disabled={locked}
          onPress={() => {
            Keyboard.dismiss();
            setPanel('seal');
          }}
        />
        {own && method !== 'face' && (
          <Action
            label="关进 48 小时冷静柜"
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
      {remote ? (
        <>
          <Sheet style={{ padding: space.pad }}>{petition}</Sheet>
          <View style={styles.group}>
            <Copy role="section">发微信，等对方盖章</Copy>
            <Copy muted>
              口令含商品名、价格、分类、时间和理由，不含工资和照片。对方在批阅台粘贴后，把批复口令发回来。
            </Copy>
            <SendCode make={() => prepareRequest(db, slip.id, getRandomBytes(12))} />
            <MenuRow label="粘贴对方的批复" onPress={() => setPanel('paste')} />
            <MenuRow label="对方没装？发请示图" onPress={() => setPanel('picture')} />
            <MenuRow label="录入微信回复并代批" onPress={() => setMethod('proxy')} />
          </View>
        </>
      ) : (
        <>
          <StampControls
            petition={petition}
            seal={seal}
            proxy={method === 'proxy'}
            credit={own}
            muted={!!s.muted}
            vetoOnly={receipt?.decision === 'vetoed'}
            approveOnly={receipt?.decision === 'approved'}
            disabled={busy || (method === 'proxy' && !manual.trim())}
            onBusyChange={(flag) => {
              if (flag) Keyboard.dismiss();
              setHolding(flag);
            }}
            onCommit={async (decision, angle) => {
              if (receipt && decision !== receipt.decision) throw new Error('请按对方的批复确认。');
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
                .catch(() => setMessage('请重新打开折子核对状态。'));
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
                ? '异地批复 · ' + (receipt.decision === 'vetoed' ? '驳回' : '准奏')
                : method === 'proxy'
                ? '远程代批章'
                : '亲笔批语'}
            </Copy>
            {byHand ? (
              <Field
                label={method === 'proxy' ? '录入微信回复' : '给对方留句话'}
                value={manual}
                editable={!locked}
                onChangeText={setManual}
                placeholder={method === 'proxy' ? '请填写原话' : '已阅'}
              />
            ) : (
              <Copy role="note">{note || '已阅。'}</Copy>
            )}
          </StampControls>
          <View style={[styles.inset, { marginTop: space.gap }]}>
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
            {receipt && <Action label="暂不采纳这份批复" disabled={locked} onPress={() => setReply(null)} />}
            {method === 'proxy' && (
              <Action label="改用异地口令" disabled={locked} onPress={() => setMethod('remote')} />
            )}
          </View>
        </>
      )}
      <Notice message={message} />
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
            setOverride(next);
            dismiss();
          }}
        />
      )}
      {panel === 'paste' && <Exchange currentId={slip.id} onClose={dismiss} />}
    </Paper>
  );
}

export default function Chamber() {
  const db = useSQLiteContext();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { summary, reply, setReply } = useLedger();
  const [slip, setSlip] = useState<Slip | null>();
  const [opened, setOpened] = useState(false);
  const cooling = slip?.status === 'cooling';
  useEffect(() => {
    if (slip && !cooling && !(reply && !slip.request_id && slip.status === 'pending')) return;
    let alive = true;
    db.getFirstAsync<Slip>('SELECT * FROM slips WHERE id=?', id ?? '')
      .then((row) => {
        if (alive) setSlip(row);
      })
      .catch(() => {
        if (alive) setSlip(null);
      });
    return () => {
      alive = false;
    };
  }, [db, id, cooling, summary, reply, slip?.id]);
  useEffect(() => () => setReply(null), [setReply]);
  if (!slip)
    return (
      <Paper modal>
        <Heading
          title={slip === null ? '未找到这张折子' : '正在开卷…'}
          icon={Stamp}
          action={<Close onClose={leave} />}
        />
      </Paper>
    );
  if (slip.status === 'pending')
    return (
      <Review
        key={slip.id}
        slip={slip}
        finish={(next) => {
          setOpened(true);
          setSlip(next);
        }}
      />
    );
  const content = (
    <Paper modal>
      <Heading title={cooling ? '冷静柜中' : '红头批复单'} icon={Stamp} action={<Close onClose={leave} />} />
      {cooling ? (
        <>
          <Sheet style={{ padding: space.side }}>
            <Petition slip={slip} />
          </Sheet>
          <View style={styles.group}>
            <Copy role="section">{dateLabel(slip.due_ms!)} 出柜</Copy>
            <Copy muted>到时会送回批阅台，买不买，留到那天再定。</Copy>
          </View>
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
