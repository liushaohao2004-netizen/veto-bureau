import { useState } from 'react';
import { Share, View } from 'react-native';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import * as Clipboard from 'expo-clipboard';
import { useLedger } from '@/db/context';
import { matchReply, receiveRequest } from '@/db/slips';
import { parseMessages, type Message } from '@/domain/protocol';
import { money } from './paper/Journal';
import { Action, Copy, Dialog, Field, MenuRow, Notice, styles, useJob, userError } from './paper/Controls';

export function Exchange({ onClose, currentId }: { onClose: () => void; currentId?: string }) {
  const db = useSQLiteContext();
  const { setReply, refresh } = useLedger();
  const { run, busy, message, setMessage } = useJob();
  const [draft, setDraft] = useState('');
  const [items, setItems] = useState<Message[]>([]);
  function inspect(text: string) {
    setDraft(text);
    setMessage('');
    try {
      setItems(parseMessages(text));
    } catch (error) {
      setItems([]);
      setMessage(userError(error));
    }
  }
  function select(item: Message) {
    void run(async () => {
      if (currentId && item.kind !== 'reply') throw new Error('这里需要对方回传的批复单。');
      const slip = item.kind === 'request' ? await receiveRequest(db, item) : await matchReply(db, item);
      if (currentId && slip.id !== currentId) throw new Error('这份批复属于另一张折子，请回批阅台粘贴。');
      setReply(item.kind === 'reply' ? item : null);
      await refresh();
      onClose();
      if (!currentId) router.push({ pathname: '/chamber', params: { id: slip.id } });
    });
  }
  return (
    <Dialog title={currentId ? '收取批复' : '粘贴微信口令'} onClose={onClose}>
      <Copy muted>点选识别出的折子再确认。口令能被转读，请自行核对发件人。</Copy>
      <Field
        label="微信消息"
        multiline
        maxLength={8193}
        placeholder="粘贴含口令的整段消息"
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
      <Notice message={message} />
      {items.map((item, i) => (
        <MenuRow
          key={item.requestId + i}
          disabled={busy}
          onPress={() => select(item)}
          label={
            item.kind === 'request'
              ? '请示 · ' + item.title
              : '批复 · ' + (item.decision === 'vetoed' ? '驳回' : '准奏')
          }
          value={item.kind === 'request' ? money(item.priceFen) : item.comment || '核对原折'}
        />
      ))}
    </Dialog>
  );
}

export function SendCode({ make, reply = false }: { make: () => Promise<string>; reply?: boolean }) {
  const { run, busy, message, setMessage } = useJob();
  const name = reply ? '批复' : '请示';
  return (
    <>
      <View style={[styles.line, { justifyContent: 'space-around' }]}>
        <Action
          disabled={busy}
          label={'复制' + name + '口令'}
          underline
          onPress={() =>
            run(async () => {
              if (!(await Clipboard.setStringAsync(await make())))
                throw new Error('复制失败，请用系统分享。');
              setMessage('口令已复制，请到微信粘贴给对方。');
            })
          }
        />
        <Action
          disabled={busy}
          label="系统分享口令"
          onPress={() =>
            run(async () => {
              await Share.share({ message: await make() });
            })
          }
        />
      </View>
      <Notice message={message} />
    </>
  );
}
