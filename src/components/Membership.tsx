import { useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import type { Outcome } from '@/billing/BillingProvider';
import { useCloud } from '@/cloud/context';
import { tcbPreview } from '@/cloud/preview';
import { useLedger } from '@/db/context';
import { usePaper } from '@/theme/theme';
import { size, space } from '@/theme/tokens';
import { CapsuleButton } from './paper';
import { Action, Copy, Dialog, Field, Notice, useJob } from './paper/Controls';
import { StampSketch } from './paper/Sketch';

const giftInputLimit = 192;
const feedback: Record<Outcome, string> = {
  granted: '正式编制已生效',
  already_owned: '权益已同步',
  code_used_by_other: '这枚兑换码已被其他账号使用',
  invalid: '兑换码无效',
  unavailable: '当前工号未入编',
};

export function Membership({ onClose, onManage = onClose }: { onClose: () => void; onManage?: () => void }) {
  const { billing, lifetime, refresh } = useLedger();
  const { profile, configured, retry, error } = useCloud();
  const { run, busy, message, setMessage } = useJob();
  const [code, setCode] = useState('');
  const c = usePaper();

  async function pasteCode() {
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (!text) return setMessage('剪贴板为空');
      if (text.length > giftInputLimit) return setMessage('兑换码过长');
      setCode(text);
      setMessage('');
    } catch {
      setMessage('无法读取剪贴板');
    }
  }

  function submit(action: 'redeem' | 'restore') {
    Keyboard.dismiss();
    void run(async () => {
      const outcome = action === 'redeem' ? await billing.redeem(code) : await billing.restore();
      if (outcome === 'granted' || outcome === 'already_owned') setCode('');
      await refresh();
      setMessage(feedback[outcome]);
    });
  }

  return (
    <Dialog title="终身正式编制" onClose={() => { if (!busy) onClose(); }}>
      <View style={[styles.status, { borderBottomColor: c.hairline }]}>
        <View style={styles.text}>
          <Copy role="section">{lifetime ? '已入编' : '免费版'}</Copy>
          {profile && <Copy role="row">{profile.code}</Copy>}
        </View>
        <StampSketch width={size.compactPlate} />
      </View>
      {!configured ? <Copy>本机模式</Copy> : !profile ? (
        <CapsuleButton label="领取工号" disabled={busy} onPress={() => run(retry)} />
      ) : !lifetime && (
        <>
          <Field
            label={tcbPreview ? '仅输入腾讯云测试码' : '正式编制兑换码'}
            placeholder="输入兑换码"
            value={code}
            editable={!busy}
            autoCorrect={false}
            autoComplete="off"
            importantForAutofill="no"
            autoCapitalize="characters"
            maxLength={giftInputLimit}
            returnKeyType="done"
            onChangeText={value => { setCode(value); setMessage(''); }}
          />
          <Action label="从剪贴板粘贴" onPress={pasteCode} disabled={busy} underline />
          <Copy role="aside" muted>兑换后绑定当前工号，无法转让。</Copy>
          <CapsuleButton label="确认兑换" disabled={busy || !code.trim()} onPress={() => submit('redeem')} />
        </>
      )}
      <Notice message={busy ? '正在核对…' : message || error} />
      {configured && profile && <Action label="恢复权益" disabled={busy} underline onPress={() => submit('restore')} />}
      {configured && <Action label="换机恢复码" disabled={busy} onPress={() => {
        onManage();
        router.push('/friends');
      }} />}
    </Dialog>
  );
}

const styles = StyleSheet.create({
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.gap,
    borderBottomWidth: size.line,
    paddingBottom: space.pad,
  },
  text: { flexShrink: 1, gap: space.xs },
});
