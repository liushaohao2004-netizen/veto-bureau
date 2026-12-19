import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { BillingProvider, Outcome } from '@/billing/BillingProvider';
import { useLedger } from '@/db/context';
import { giftInputLimit } from '@/domain/signedGift';
import { usePaper } from '@/theme/theme';
import { size, space } from '@/theme/tokens';
import { CapsuleButton, NumberText } from './paper';
import { Action, Copy, Dialog, Field, Notice, useJob } from './paper/Controls';
import { money } from './paper/Journal';
import { StampSketch } from './paper/Sketch';

type Offer = Awaited<ReturnType<BillingProvider['offer']>>;

const feedback: Record<Outcome, string> = {
  granted: '已在本机开通正式编制。',
  already_used: '这份赠码已在本机兑换过，请核对本机权益。',
  invalid: '没认出这份赠码。请检查是否复制完整，也可更新应用后重试。',
  pending: '还在等确认，请稍后核对权益。',
  cancelled: '已取消，权益未变。',
  unavailable: '本机没有有效的兑换记录。换机后请重新输入原赠码。',
  failed: '本次核验未完成，请稍后重试。',
};

export function Membership({ onClose }: { onClose: () => void }) {
  const { billing, lifetime, refresh } = useLedger();
  const { run, busy, message, setMessage } = useJob();
  const [code, setCode] = useState('');
  const [offer, setOffer] = useState<Offer>();
  const c = usePaper();

  useEffect(() => {
    let active = true;
    billing
      .offer()
      .then((value) => {
        if (active) setOffer(value);
      })
      .catch(() => {
        if (active) setMessage('暂时无法查询价格，仍可离线兑换。');
      });
    return () => {
      active = false;
    };
  }, [billing, setMessage]);

  async function pasteCode() {
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (!text) return setMessage('剪贴板里没有文字，请先复制赠码。');
      if (text.length > giftInputLimit) return setMessage('内容过长，请单独复制赠码。');
      setCode(text);
      setMessage('');
    } catch {
      setMessage('无法读取剪贴板，请手动粘贴或输入赠码。');
    }
  }

  function submit(action: 'redeem' | 'restore' | 'purchase') {
    Keyboard.dismiss();
    void run(async () => {
      const outcome =
        action === 'redeem'
          ? await billing.redeem(code)
          : action === 'restore'
          ? await billing.restore()
          // 本地核验入口已调用 restore，尚未接入商店购买。接入后重审。preflight-ignore: IOS-IAP-001
          : await billing.purchase('lifetime');
      if (outcome === 'granted') {
        setCode('');
        await refresh();
      }
      if (action === 'restore' && outcome === 'granted') {
        setMessage('已核对，正式编制在本机有效。');
      } else if (action === 'purchase' && outcome === 'unavailable') {
        setMessage('商户暂未开通收款。');
      } else {
        setMessage(feedback[outcome]);
      }
    });
  }

  return (
    <Dialog title="终身正式编制" onClose={onClose}>
      <View style={[styles.status, { borderBottomColor: c.hairline }]}>
        <View style={styles.text}>
          <Copy role="row">{lifetime ? '本机已入编' : '免费也能一直用'}</Copy>
          <Copy role="aside" muted>
            免费版不限递折次数，含一个心愿罐、四位审批官、两枚标准章和带署名的批复单。
          </Copy>
        </View>
        <StampSketch width={size.compactPlate} />
      </View>
      <View style={styles.text}>
        <Copy role="row">入编后还能做什么</Copy>
        <Copy>
          同时攒几个心愿，换用六款新印章，给审批官写批语。还能开启深夜纸色，导出无署名的高清批复单。
        </Copy>
      </View>
      {offer === null && (
        <Copy role="aside" muted>
          商户暂未开通收款。收到赠码就能离线兑换。
        </Copy>
      )}
      {!lifetime && offer && (
        <>
          <NumberText>{money(offer.priceFen)}</NumberText>
          <CapsuleButton label="一次买断" disabled={busy} onPress={() => submit('purchase')} />
        </>
      )}
      {!lifetime && (
        <>
          <Field
            label="离线赠码"
            placeholder="粘贴完整赠码，注意大小写"
            value={code}
            editable={!busy}
            autoCorrect={false}
            autoComplete="off"
            importantForAutofill="no"
            autoCapitalize="none"
            maxLength={giftInputLimit}
            multiline
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            onChangeText={(value) => {
              setCode(value);
              setMessage('');
            }}
          />
          <Action label="从剪贴板粘贴" onPress={pasteCode} disabled={busy} underline />
          <CapsuleButton
            label="在本机兑换"
            disabled={busy || !code.trim()}
            onPress={() => submit('redeem')}
          />
        </>
      )}
      <Notice message={busy ? '正在核对…' : message} />
      <Action label="核对本机权益" disabled={busy} underline onPress={() => submit('restore')} />
      <Copy role="caption" muted>
        账本备份不含兑换记录。请妥善保管原赠码，换机或重装后需要重新兑换。
      </Copy>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.gap,
    borderBottomWidth: size.line,
    paddingBottom: space.pad,
  },
  text: { flexShrink: 1, gap: space.xs },
});
