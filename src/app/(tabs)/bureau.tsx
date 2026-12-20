import { useState } from 'react';
import { Platform, View } from 'react-native';
import Landmark from 'lucide-react-native/icons/landmark';
import { useSQLiteContext } from 'expo-sqlite';
import { Directory, File } from 'expo-file-system';
import { getDocumentAsync } from 'expo-document-picker';
import { router } from 'expo-router';
import { useCloud } from '@/cloud/context';
import { tcbPreview } from '@/cloud/preview';
import { useLedger, useRows } from '@/db/context';
// 审批官自定义批语仅存本机，好友批复为一对一收发，无公开发布入口。preflight-ignore: IOS-AI-002
import { addComment, clearDemos, loadDemos, removeComment, saveSettings } from '@/db/slips';
import { clearData, exportBackup, importBackup, MAX_BACKUP_BYTES } from '@/db/backup';
import { defaultSeal, type CustomComment, type Officer } from '@/db/types';
import { officers } from '@/domain/officers';
import { clearPrivatePhotos } from '@/photos';
import { space } from '@/theme/tokens';
import { Paper, CapsuleButton } from '@/components/paper';
import { Heading, money } from '@/components/paper/Journal';
import {
  Action,
  Choices,
  Copy,
  Dialog,
  Field,
  MenuRow,
  Notice,
  styles,
  useJob,
} from '@/components/paper/Controls';
import { SalaryEditor } from '@/components/Editors';
import { Membership } from '@/components/Membership';
import { SealCabinet } from '@/components/SealCabinet';
import { sealNames } from '@/components/motion/Seal';

type Panel = 'salary' | 'officer' | 'seal' | 'comments' | 'member' | 'examples' | 'backup' | 'clear';

function Comments({ close }: { close: () => void }) {
  const db = useSQLiteContext();
  const { summary, refresh, lifetime } = useLedger();
  const [officer, setOfficer] = useState<Officer>(summary.officer);
  const [body, setBody] = useState('');
  const [confirm, setConfirm] = useState('');
  const items = useRows<CustomComment>(
    'SELECT * FROM custom_comments WHERE officer=? ORDER BY rowid DESC',
    officer,
  );
  const { busy, message, run } = useJob();
  return (
    <Dialog title="我的批语库" onClose={close}>
      <Choices value={officer} onChange={setOfficer} options={officers} />
      <Field label="新批语" value={body} onChangeText={setBody} placeholder="写一句批语" />
      <CapsuleButton
        label="记入批语库"
        disabled={busy || !body.trim()}
        onPress={() =>
          run(async () => {
            await addComment(db, officer, body, lifetime);
            setBody('');
            await refresh();
          })
        }
      />
      <Notice message={message} />
      {items.map((item) => (
        <View key={item.id} style={styles.line}>
          <Copy style={{ flex: 1 }}>{item.body}</Copy>
          <Action
            label={confirm === item.id ? '确认移除' : '移除'}
            disabled={busy}
            onPress={() => {
              if (confirm !== item.id) return setConfirm(item.id);
              void run(async () => {
                await removeComment(db, item.id);
                setConfirm('');
                await refresh();
              });
            }}
          />
        </View>
      ))}
    </Dialog>
  );
}

function DataDialog({ clear, close }: { clear: boolean; close: () => void }) {
  const db = useSQLiteContext();
  const { forget } = useCloud();
  const { refresh, lifetime, setReply } = useLedger();
  const { busy, run, message, setMessage } = useJob();
  const [content, setContent] = useState<{ name: string; text: string }>();
  const [eraseRights, setEraseRights] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  function choose() {
    void run(async () => {
      const result = await getDocumentAsync({
        type: ['application/json', 'text/plain', 'application/octet-stream'],
        // Android grants access to the picked URI. Expo Go's shared picker cache can be outside this project's scope.
        copyToCacheDirectory: Platform.OS !== 'android',
      });
      const doc = result.assets?.[0];
      if (!doc) return;
      const file = new File(doc.uri);
      if ((doc.size ?? file.size) > MAX_BACKUP_BYTES) throw new Error('备份文件超过 10 兆。');
      setContent({ name: doc.name, text: await file.text() });
    });
  }
  function write() {
    void run(async () => {
      const text = await exportBackup(db);
      const destination = await Directory.pickDirectoryAsync();
      const file = destination.createFile('剁手审批局-' + Date.now() + '.json', 'application/json');
      await file.write(text);
      setMessage('备份已导出');
    });
  }
  function replace() {
    void run(async () => {
      if (clear) {
        await clearData(db, eraseRights);
        if (eraseRights) await forget();
      } else if (content) await importBackup(db, content.text, lifetime);
      else return;
      setReply(null);
      let warning = '';
      try {
        clearPrivatePhotos();
      } catch {
        warning = '部分旧图未清理';
      }
      await refresh();
      if (warning) {
        setMessage(warning);
        return;
      }
      if (clear) close();
      else {
        setContent(undefined);
        setMessage('账本已恢复');
      }
    });
  }
  return (
    <Dialog
      title={clear ? '清空本机数据' : content ? '确认恢复备份' : '账本备份'}
      onClose={() => {
        if (!busy) close();
      }}
    >
      {clear || content ? (
        <>
          {content && <Copy role="row">{content.name}</Copy>}
          <Copy>{!clear ? '将覆盖本机账本并删除配图。'
            : eraseRights ? '清空不可撤销，退出前请保存恢复码。' : '本机账本和配图将永久删除。'}</Copy>
          {clear && (
            <MenuRow
              label="同时退出工号"
              toggle={eraseRights}
              onPress={() => {
                setEraseRights(!eraseRights);
                setConfirmed(false);
              }}
            />
          )}
          {clear && (
            <MenuRow label="已知晓风险" toggle={confirmed} onPress={() => setConfirmed(!confirmed)} />
          )}
          <CapsuleButton
            label={clear ? '确认清空' : '覆盖并恢复'}
            disabled={busy || (clear && !confirmed)}
            onPress={replace}
          />
        </>
      ) : (
        <>
          <MenuRow label="导出备份" value="含薪资 · 未加密" disabled={busy} onPress={write} />
          <MenuRow label="从文件恢复" value="最多 10 兆" disabled={busy} onPress={choose} />
        </>
      )}
      <Notice message={message} />
    </Dialog>
  );
}

// Select the hook once per build so release never subscribes to demo rows.
const useDemoCount = __DEV__
  ? function useDemoCount() {
      return useRows<{ count: number }>("SELECT COUNT(*) AS count FROM slips WHERE origin='demo'")[0]?.count ?? 0;
    }
  : () => 0;

export default function Bureau() {
  const { summary: s, refresh, lifetime } = useLedger();
  const { profile, configured } = useCloud();
  const db = useSQLiteContext();
  const { run, message, busy, setMessage } = useJob();
  const [panel, setPanel] = useState<Panel | null>(null);
  const seal = defaultSeal(s.seal, lifetime);
  const demo = useDemoCount();
  function close() {
    setMessage('');
    setPanel(null);
  }
  function change(patch: Parameters<typeof saveSettings>[1]) {
    return run(async () => {
      await saveSettings(db, patch, lifetime);
      await refresh();
      close();
    });
  }
  return (
    <Paper>
      <Heading title={tcbPreview ? '审批局 · 腾讯云测试' : '审批局'} icon={Landmark} />
      <View style={styles.inset}>
        <MenuRow label="使用说明" value="含隐私说明" onPress={() => router.push('/guide')} />
        <Copy role="section" style={{ marginTop: space.section }}>批阅偏好</Copy>
        <MenuRow
          label="薪资与奶茶"
          value={'时薪 ' + money(s.hourly_fen) + ' · 每杯 ' + money(s.tea_fen)}
          onPress={() => setPanel('salary')}
        />
        <MenuRow label="默认审批官" value={officers[s.officer]} onPress={() => setPanel('officer')} />
        <MenuRow label="默认印章" value={sealNames[seal]} onPress={() => setPanel('seal')} />
        <MenuRow
          label="自定义批语"
          value={lifetime ? '管理' : '正式编制'}
          onPress={() => setPanel(lifetime ? 'comments' : 'member')}
        />
        <MenuRow
          label="静音"
          toggle={!!s.muted}
          disabled={busy}
          onPress={() => change({ muted: s.muted ? 0 : 1 })}
        />
        <MenuRow
          label="深夜纸色"
          toggle={s.theme === 'dark' && lifetime}
          value={lifetime ? undefined : '正式编制'}
          disabled={busy}
          onPress={() =>
            lifetime ? change({ theme: s.theme === 'dark' ? 'light' : 'dark' }) : setPanel('member')
          }
        />
        <MenuRow
          label="工号与搭子"
          value={profile?.code ?? (configured ? '领取工号' : '本机模式')}
          onPress={() => router.push('/friends')}
        />
        <MenuRow
          label="终身正式编制"
          value={lifetime ? '已开通' : '权益与兑换'}
          onPress={() => setPanel('member')}
        />
        <Copy role="section" style={{ marginTop: space.section }}>
          本机账本
        </Copy>
        {__DEV__ && (
          <MenuRow label="演示折子" value={demo ? '管理' : '载入三件'} onPress={() => setPanel('examples')} />
        )}
        <MenuRow label="账本备份" value="导出与恢复" onPress={() => setPanel('backup')} />
        <MenuRow label="清空本机数据" onPress={() => setPanel('clear')} />
        {!panel && <Notice message={message} />}
      </View>
      {panel === 'salary' && (
        <Dialog title="薪资与奶茶" onClose={close}>
          <SalaryEditor
            save={async (values) => {
              await saveSettings(db, values, lifetime);
              await refresh();
              close();
            }}
          />
        </Dialog>
      )}
      {panel === 'officer' && (
        <Dialog title="默认审批官" onClose={close}>
          <Choices value={s.officer} options={officers} onChange={(officer) => change({ officer })} />
          <Notice message={message} />
        </Dialog>
      )}
      {panel === 'seal' && (
        <SealCabinet
          scope="default"
          value={seal}
          onSelect={next => change({ seal: next })}
          onClose={close}
          busy={busy}
          message={message}
        />
      )}
      {panel === 'comments' && <Comments close={close} />}
      {panel === 'member' && <Membership onClose={close} />}
      {__DEV__ && panel === 'examples' && (
        <Dialog title="演示折子" onClose={close}>
          <CapsuleButton
            label={demo ? '重载三件' : '载入三件'}
            disabled={busy}
            onPress={() =>
              run(async () => {
                await loadDemos(db);
                await refresh();
                close();
                router.navigate('/');
              })
            }
          />
          {!!demo && (
            <Action
              label="清除演示折"
              disabled={busy}
              onPress={() =>
                run(async () => {
                  await clearDemos(db);
                  await refresh();
                  close();
                })
              }
            />
          )}
          <Notice message={message} />
        </Dialog>
      )}
      {(panel === 'backup' || panel === 'clear') && <DataDialog clear={panel === 'clear'} close={close} />}
    </Paper>
  );
}
