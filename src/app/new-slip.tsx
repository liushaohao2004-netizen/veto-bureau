import { useEffect, useState } from 'react';
import { Keyboard, Pressable, View } from 'react-native';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import ImagePlus from 'lucide-react-native/icons/image-plus';
import Pencil from 'lucide-react-native/icons/pencil';
import { useCloud } from '@/cloud/context';
import type { Friend } from '@/cloud/contracts';
import { useLedger } from '@/db/context';
import { createSlip, updateSlip } from '@/db/slips';
import type { Slip } from '@/db/types';
import { categories } from '@/domain/officers';
import { isCategory, type Category } from '@/domain/protocol';
import { parseFen } from '@/domain/conversion';
import { approvalPhoto, choosePhoto, keepPhoto, photoUri, removePrivatePhoto } from '@/photos';
import { type, space } from '@/theme/tokens';
import { CapsuleButton, Paper, PicturePlate } from '@/components/paper';
import { Heading } from '@/components/paper/Journal';
import { Action, Choices, Close, Copy, Field, Notice, styles, useJob } from '@/components/paper/Controls';
import { FriendPicker } from '@/components/FriendPicker';
import { Conversion } from '@/components/Product';

const reasons = ['打折正好', '提高效率', '犒劳自己', '限量发售', '搭子支持'];
const methods = { local: '本地秒批', cloud: '交给好友批', remote: '发图问朋友', face: '面对面' };

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

export default function NewSlip() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useSQLiteContext();
  const [initial, setInitial] = useState<Slip | null>();
  useEffect(() => {
    if (id === undefined) return;
    let active = true;
    db.getFirstAsync<Slip>(
      `SELECT * FROM slips WHERE id=? AND origin='own' AND status IN ('pending','cooling')
       AND sync_state IS NULL`, id,
    ).then(row => {
      if (active) setInitial(row);
    }).catch(() => {
      if (active) setInitial(null);
    });
    return () => { active = false; };
  }, [db, id]);

  if (id === undefined) return <SlipForm />;
  if (initial?.id === id) return <SlipForm key={id} initial={initial} />;
  return (
    <Paper modal>
      <Heading icon={Pencil} title="编辑折子" action={<Close onClose={leave} />} />
      <Copy muted style={styles.inset}>{initial === null ? '折子不可编辑' : '正在开卷'}</Copy>
    </Paper>
  );
}

function SlipForm({ initial }: { initial?: Slip }) {
  const { summary: s, refresh, setReply } = useLedger();
  const { send } = useCloud();
  const db = useSQLiteContext();
  // Undefined keeps the existing file; null explicitly removes it.
  const [replacement, setReplacement] = useState<string | null>();
  const photo = replacement === undefined ? photoUri(initial?.image_path ?? null) : replacement;
  const [title, setTitle] = useState(initial?.title ?? '');
  const [price, setPrice] = useState(initial ? String(initial.price_fen / 100) : '');
  const [category, setCategory] = useState<Category>(isCategory(initial?.category) ? initial.category : 'home');
  const [method, setMethod] = useState<keyof typeof methods>('local');
  const [reason, setReason] = useState(initial?.reason ?? '');
  const { run, busy, message, setMessage } = useJob();
  const allowExit = usePreventRemove(busy);
  const fen = parseFen(price);
  const valid = !!fen && !!title.trim();

  function submit(friend?: Friend, attach = false) {
    Keyboard.dismiss();
    const recipient = method === 'cloud' ? friend : method;
    if (!fen || !title.trim() || !recipient) return;
    void run(async () => {
      const shared = friend && photo && attach ? await approvalPhoto(photo) : null;
      const file = replacement ? await keepPhoto(replacement) : null;
      const draft = {
        title, price_fen: fen, category, reason,
        ...(replacement !== undefined && { image_path: file?.name ?? null }),
      };
      let saved: Slip;
      try {
        if (initial) {
          saved = await updateSlip(db, initial.id, draft, removePrivatePhoto);
        } else if (typeof recipient === 'string') {
          saved = await createSlip(db, { ...draft, method: recipient });
        } else {
          saved = await send(draft, recipient, shared);
        }
      } catch (error) {
        if (file) removePrivatePhoto(file.name);
        throw error;
      }
      if (initial) setReply(null);
      if (!friend) await refresh();
      allowExit();
      if (initial) leave();
      else router.replace({ pathname: '/chamber', params: { id: saved.id } });
    });
  }

  return (
    <Paper modal>
      <Heading
        icon={Pencil}
        title={initial ? '编辑折子' : '递折子'}
        context={initial ? (initial.status === 'cooling' ? '冷静柜中' : '待批') : s.vault_name ?? undefined}
        action={<Close onClose={() => { if (!busy) leave(); }} />}
      />
      <View style={styles.form} pointerEvents={busy ? 'none' : 'auto'}>
        <View style={[styles.line, { gap: space.side }]}>
          <Pressable
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={photo ? '更换配图' : '添加配图'}
            style={({ pressed }) => [styles.action, pressed && styles.press]}
            onPress={() =>
              run(async () => {
                const uri = await choosePhoto();
                if (uri) setReplacement(uri);
              })
            }
          >
            {photo ? (
              <PicturePlate ground="straw" uri={photo} label={title || '商品配图'} tilted />
            ) : (
              <PicturePlate ground="straw" icon={ImagePlus} tilted />
            )}
            <Copy role="caption" muted>{photo ? '换张图' : '加配图'}</Copy>
          </Pressable>
          <View style={{ flex: 1, gap: space.sm }}>
            <Field
              label="想买什么"
              value={title}
              maxLength={60}
              placeholder="商品名"
              editable={!busy}
              onChangeText={value => { setTitle(value); setMessage(''); }}
            />
            <Field
              label="到手价（元）"
              amount
              value={price}
              placeholder="0.00"
              editable={!busy}
              onChangeText={value => { setPrice(value); setMessage(''); }}
              style={type.detail}
            />
          </View>
        </View>
        {photo && <Action label="移除配图" onPress={() => { setReplacement(null); setMessage(''); }} />}
        {fen ? (
          <Conversion
            price={fen}
            rate={initial?.hourly_fen ?? s.hourly_fen}
            tea={initial?.tea_fen ?? s.tea_fen}
            goal={initial ? initial.target_fen : s.goal}
          />
        ) : price ? (
          <Copy muted>金额有误</Copy>
        ) : null}
        <View>
          <Copy role="label" muted>分类</Copy>
          <Choices options={categories} value={category} onChange={setCategory} compact />
        </View>
        <View>
          <Field
            label="求批理由"
            value={reason}
            editable={!busy}
            placeholder="选填"
            onChangeText={value => { setReason(value); setMessage(''); }}
          />
          <Choices
            options={Object.fromEntries(reasons.map(r => [r, r]))}
            value={reason}
            onChange={setReason}
            compact
          />
        </View>
        {!initial && (
          <View>
            <Copy role="label" muted>交给谁批</Copy>
            <Choices options={methods} value={method} onChange={setMethod} compact />
          </View>
        )}
        <Notice message={message} />
        {!initial && method === 'cloud' ? (
          <FriendPicker photo={photo} busy={busy} disabled={!valid} onSend={submit} />
        ) : (
          <CapsuleButton
            label={initial ? '保存修改' : '递交审批'}
            onPress={() => submit()}
            disabled={busy || !valid}
          />
        )}
      </View>
    </Paper>
  );
}
