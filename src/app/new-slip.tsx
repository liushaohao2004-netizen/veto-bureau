import { useState } from 'react';
import { Pressable, View, Keyboard } from 'react-native';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import ImagePlus from 'lucide-react-native/icons/image-plus';
import Pencil from 'lucide-react-native/icons/pencil';
import { useLedger } from '@/db/context';
import { createSlip } from '@/db/slips';
import type { ReviewMethod } from '@/db/types';
import { categories } from '@/domain/officers';
import type { Category } from '@/domain/protocol';
import { parseFen } from '@/domain/conversion';
import { choosePhoto, keepPhoto } from '@/photos';
import { type, space } from '@/theme/tokens';
import { CapsuleButton, Paper, PicturePlate } from '@/components/paper';
import { Heading } from '@/components/paper/Journal';
import { Action, Choices, Close, Copy, Field, Notice, styles, useJob } from '@/components/paper/Controls';
import { Conversion } from '@/components/Product';

const reasons = ['打折等于赚钱', '买了提升生产力', '今天上班太委屈了', '限量错过拍大腿', '对象肯定会支持'];
const methods = { local: '本地秒批', face: '面对面', remote: '异地口令', proxy: '远程代批' };

export default function NewSlip() {
  const { summary: s, refresh } = useLedger();
  const db = useSQLiteContext();
  const [photo, setPhoto] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  const [category, setCategory] = useState<Category>('home');
  const [method, setMethod] = useState<ReviewMethod>('local');
  const [reason, setReason] = useState('');
  const { run, busy, message } = useJob();
  const fen = parseFen(price);

  function submit() {
    Keyboard.dismiss();
    if (!fen || !title.trim()) return;
    void run(async () => {
      const file = photo ? await keepPhoto(photo) : null;
      const result = await createSlip(db, {
        title,
        price_fen: fen,
        category,
        method,
        reason,
        image_path: file?.name,
      }).catch((error) => {
        if (file?.exists) file.delete();
        throw error;
      });
      await refresh();
      router.replace({ pathname: '/chamber', params: { id: result.id } });
    });
  }

  return (
    <Paper modal>
      <Heading
        icon={Pencil}
        title="递折子"
        context={'记入 · ' + s.vault_name}
        action={
          <Close
            onClose={() => {
              if (!busy) router.back();
            }}
          />
        }
      />
      <View style={styles.form}>
        <View style={[styles.line, { gap: space.side }]}>
          <Pressable
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={photo ? '更换配图' : '添加配图'}
            style={({ pressed }) => [styles.action, pressed && styles.press]}
            onPress={() =>
              run(async () => {
                const uri = await choosePhoto();
                if (uri) setPhoto(uri);
              })
            }
          >
            {photo ? (
              <PicturePlate ground="straw" uri={photo} label={title || '商品配图'} tilted />
            ) : (
              <PicturePlate ground="straw" icon={ImagePlus} tilted />
            )}
            <Copy role="caption" muted>
              {photo ? '换张图' : '配图可选'}
            </Copy>
          </Pressable>
          <View style={{ flex: 1, gap: space.sm }}>
            <Field
              label="想买什么"
              value={title}
              maxLength={60}
              placeholder="商品名"
              onChangeText={setTitle}
            />
            <Field
              label="到手价（元）"
              amount
              value={price}
              placeholder="0.00"
              onChangeText={setPrice}
              style={type.detail}
            />
          </View>
        </View>
        {photo && <Action label="移除配图" onPress={() => setPhoto(null)} />}
        {fen ? (
          <Conversion price={fen} rate={s.hourly_fen} tea={s.tea_fen} goal={s.goal} />
        ) : price ? (
          <Copy muted>请填写正数金额，最多两位小数。</Copy>
        ) : null}
        <View>
          <Copy role="label" muted>
            这回心动的是
          </Copy>
          <Choices options={categories} value={category} onChange={setCategory} compact />
        </View>
        <View>
          <Field label="求批理由" value={reason} placeholder="一句话打动审批官" onChangeText={setReason} />
          <Choices
            options={Object.fromEntries(reasons.map((r) => [r, r]))}
            value={reason}
            onChange={setReason}
            compact
          />
        </View>
        <View>
          <Copy role="label" muted>
            交给谁批
          </Copy>
          <Choices options={methods} value={method} onChange={setMethod} compact />
        </View>
        <Notice message={message} />
        <CapsuleButton
          label={method === 'remote' ? '去递给对方' : '递交审批'}
          onPress={submit}
          disabled={busy || !title.trim() || !fen}
        />
      </View>
    </Paper>
  );
}
