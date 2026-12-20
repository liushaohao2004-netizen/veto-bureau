import { useEffect, useState } from 'react';
import { Keyboard, View } from 'react-native';
import { router, useNavigation } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import * as Clipboard from 'expo-clipboard';
import { useLedger } from '@/db/context';
import { matchReply, receiveRequest } from '@/db/slips';
import { parseMessages, parseQrOrText, type Message } from '@/domain/protocol';
import { pickApprovalImage } from '@/scanPhoto';
import { space } from '@/theme/tokens';
import { CapsuleButton } from './paper';
import { money } from './paper/Journal';
import { Action, Dialog, Field, MenuRow, Notice, styles, useJob, userError } from './paper/Controls';

type ExchangeProps =
  | { onClose: () => void }
  | { currentId: string; requestText: string; onManual: () => void };

export function Exchange(props: ExchangeProps) {
  const db = useSQLiteContext();
  const navigation = useNavigation();
  const { setReply, refresh } = useLedger();
  const { run, busy, message, setMessage } = useJob();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [items, setItems] = useState<Message[]>([]);
  const [copied, setCopied] = useState(false);
  const receiving = 'currentId' in props;

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function select(item: Message) {
    if (!navigation.isFocused()) return;
    if (receiving && item.kind !== 'reply') throw new Error('请用朋友发来的批复');
    const slip = item.kind === 'request' ? await receiveRequest(db, item) : await matchReply(db, item);
    if (receiving && slip.id !== props.currentId) throw new Error('批复与原折不符');
    await refresh();
    if (!navigation.isFocused()) return;
    Keyboard.dismiss();
    setReply(item.kind === 'reply' ? item : null);
    if (!receiving) {
      props.onClose();
      router.push({ pathname: '/chamber', params: { id: slip.id } });
    }
  }

  function inspect(text: string) {
    setDraft(text);
    setMessage('');
    try {
      setItems(!text.trim() ? [] : /^\s*[QR]\d+:/.test(text) ? [parseQrOrText(text)] : parseMessages(text));
    } catch (error) {
      setItems([]);
      setMessage(userError(error));
    }
  }
  const actions = (
    <>
      <CapsuleButton
        label={busy ? '处理中…' : receiving ? '识图收批复' : '从相册选图识别'}
        disabled={busy}
        onPress={() => run(async () => {
          Keyboard.dismiss();
          const item = await pickApprovalImage();
          if (item) await select(item);
        })}
      />
      {!expanded && <Notice message={message} />}
      <View style={[styles.wrap, { justifyContent: 'space-evenly' }]}>
        {receiving && <Action label="手动记下决定" disabled={busy} underline onPress={props.onManual} />}
        <Action
          disabled={busy}
          label={expanded ? '收起口令' : receiving ? '口令兜底' : '改用文字口令'}
          onPress={() => {
            Keyboard.dismiss();
            setMessage('');
            setExpanded(!expanded);
          }}
        />
      </View>
      {expanded && (
        <>
          {receiving && (
            <Action
              label={copied ? '已复制' : '复制请示口令'}
              disabled={busy || copied}
              onPress={() => run(async () => {
                if (!await Clipboard.setStringAsync(props.requestText)) throw new Error('复制失败');
                setCopied(true);
              })}
            />
          )}
          <Field
            label={receiving ? '批复口令' : '微信消息'}
            multiline
            editable={!busy}
            autoCorrect={false}
            autoCapitalize="none"
            maxLength={8193}
            placeholder="粘贴口令"
            value={draft}
            onChangeText={inspect}
            style={{ maxHeight: 106 }}
          />
          <Action
            label="从剪贴板粘贴"
            onPress={() => run(async () => inspect(await Clipboard.getStringAsync()))}
            disabled={busy}
            underline
          />
          {items.map((item, i) => (
            <MenuRow
              key={item.requestId + i}
              disabled={busy}
              onPress={() => run(() => select(item))}
              label={
                item.kind === 'request'
                  ? '请示 · ' + item.title
                  : '批复 · ' + (item.decision === 'vetoed' ? '驳回' : '准奏')
              }
              value={item.kind === 'request' ? money(item.priceFen) : item.comment || '核对原折'}
            />
          ))}
        </>
      )}
      {expanded && <Notice message={message} />}
    </>
  );
  return receiving ? (
    <View style={[styles.inset, { gap: space.sm, marginTop: space.pad }]}>{actions}</View>
  ) : (
    <Dialog title="识图收折" onClose={() => { if (!busy) props.onClose(); }}>{actions}</Dialog>
  );
}
