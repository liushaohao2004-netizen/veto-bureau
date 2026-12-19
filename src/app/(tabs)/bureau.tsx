import { useState } from 'react';
import { View } from 'react-native';
import Landmark from 'lucide-react-native/icons/landmark';
import { useSQLiteContext } from 'expo-sqlite';
import { Directory, File } from 'expo-file-system';
import { getDocumentAsync } from 'expo-document-picker';
import { router } from 'expo-router';
import { useLedger, useRows } from '@/db/context';
// 批语仅存本机私有账本，无公开发布入口。preflight-ignore: IOS-AI-002
import { addComment, clearDemos, loadDemos, removeComment, saveSettings } from '@/db/slips';
import { clearData, exportBackup, importBackup, MAX_BACKUP_BYTES } from '@/db/backup';
import type { CustomComment, Officer } from '@/db/types';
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

type Panel = 'salary' | 'officer' | 'seal' | 'comments' | 'member' | 'examples' | 'backup' | 'clear' | 'privacy';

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
      <Field label="优先采用你的批语" value={body} onChangeText={setBody} placeholder="给这位审批官加一句" />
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
  const { refresh, lifetime, setReply } = useLedger();
  const { busy, run, message, setMessage } = useJob();
  const [content, setContent] = useState<{ name: string; text: string }>();
  const [eraseRights, setEraseRights] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  function choose() {
    void run(async () => {
      const result = await getDocumentAsync({
        type: ['application/json', 'text/plain', 'application/octet-stream'],
        copyToCacheDirectory: true,
      });
      const doc = result.assets?.[0];
      if (!doc) return;
      const copy = new File(doc.uri);
      if ((doc.size ?? copy.size) > MAX_BACKUP_BYTES) throw new Error('备份文件超过 10 兆。');
      setContent({ name: doc.name, text: await copy.text() });
    });
  }
  function write() {
    void run(async () => {
      const text = await exportBackup(db);
      const destination = await Directory.pickDirectoryAsync();
      const file = destination.createFile('剁手审批局-' + Date.now() + '.json', 'application/json');
      await file.write(text);
      setMessage('文字备份已写入所选文件夹。');
    });
  }
  function replace() {
    void run(async () => {
      if (clear) await clearData(db, eraseRights);
      else if (content) await importBackup(db, content.text, lifetime);
      else return;
      setReply(null);
      let warning = '';
      try {
        clearPrivatePhotos();
      } catch {
        warning = '账本已更新，部分旧配图未能清理。';
      }
      await refresh();
      if (warning) {
        setMessage(warning);
        return;
      }
      if (clear) close();
      else {
        setContent(undefined);
        setMessage('已恢复备份。异地折子需重新生成口令。');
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
          <Copy>
            {clear ? '清空后将回到首次引导。' : '这份文字备份将替换当前账本。'}
            本机原有折子、配图、目标、批语和设置会被移除，无法撤销。相册和外部备份不会改变。
          </Copy>
          {clear && (
            <MenuRow
              label="同时清除本机兑换记录"
              toggle={eraseRights}
              onPress={() => {
                setEraseRights(!eraseRights);
                setConfirmed(false);
              }}
            />
          )}
          <Copy muted>
            {eraseRights ? '清除后需凭原赠码重新核验，请先妥善保管。' : '保留本机已核验的兑换权益。'}
          </Copy>
          {clear && (
            <MenuRow label="我已了解，仍要清空" toggle={confirmed} onPress={() => setConfirmed(!confirmed)} />
          )}
          <CapsuleButton
            label={clear ? '确认清空' : '确认覆盖并恢复'}
            disabled={busy || (clear && !confirmed)}
            onPress={replace}
          />
        </>
      ) : (
        <>
          <Copy>文字备份含薪资、目标、本人折子及自定义批语。文件未加密，请保存在私人文件夹。</Copy>
          <Copy muted>不含配图、口令、演示、他人请示或兑换记录。恢复后需重新发送异地请示。</Copy>
          <MenuRow label="导出文字备份" value="选择文件夹" disabled={busy} onPress={write} />
          <MenuRow label="从文件恢复" value="最多 10 兆" disabled={busy} onPress={choose} />
        </>
      )}
      <Notice message={message} />
    </Dialog>
  );
}

export default function Bureau() {
  const { summary: s, refresh, lifetime } = useLedger();
  const db = useSQLiteContext();
  const { run, message, busy, setMessage } = useJob();
  const [panel, setPanel] = useState<Panel | null>(null);
  const seal = lifetime ? s.seal : 'standard';
  const demo =
    useRows<{ count: number }>("SELECT COUNT(*) AS count FROM slips WHERE origin='demo'")[0]?.count ?? 0;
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
      <Heading title="审批局" icon={Landmark} context="本机档案 · 免登录" />
      <View style={styles.inset}>
        <Copy role="section">批阅偏好</Copy>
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
          label="终身正式编制"
          value={lifetime ? '已开通' : '权益与兑换'}
          onPress={() => setPanel('member')}
        />
        <Copy role="section" style={{ marginTop: space.section }}>
          本机账本
        </Copy>
        <MenuRow label="演示折子" value={demo ? '管理' : '载入三件'} onPress={() => setPanel('examples')} />
        <MenuRow label="账本备份" value="导出与恢复" onPress={() => setPanel('backup')} />
        <MenuRow label="隐私与本地存储" onPress={() => setPanel('privacy')} />
        <MenuRow label="清空本机数据" onPress={() => setPanel('clear')} />
        {!panel && <Notice message={message} />}
      </View>
      {panel === 'salary' && (
        <Dialog title="薪资与奶茶" onClose={close}>
          <Copy muted>新的换算只用于之后递交的折子。</Copy>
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
      {panel === 'examples' && (
        <Dialog title="演示折子" onClose={close}>
          <Copy>
            华夫饼机、机械键盘和陶艺课，各递一张。演示折可盖章、导图，不记入拦截额、心愿罐或正式档案。重新载入会替换上次演示。
          </Copy>
          <CapsuleButton
            label={demo ? '重载三件演示折' : '载入三件演示折'}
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
      {panel === 'privacy' && (
        <Dialog title="隐私与本地存储" onClose={close}>
          <Copy>这是个人消费模拟工具，仅供娱乐。心愿罐只记下没花的钱，不连接银行卡，也不实际存款。</Copy>
          <Copy>
            薪资、心愿、折子和批语留在本机，审批官在本机生成批语。兑换只保存摘要和渠道记录。卸载可能丢失本机数据。
          </Copy>
          <Copy>
            只在你选图时取所选图片，另存缩小的副本。保存批复单只申请相册写入，无法写入时改用系统分享。
          </Copy>
          <Copy>点粘贴才读取剪贴板。口令能被他人解读，无法验证身份。分享图可隐藏工时，避免时薪被反推。</Copy>
          <Copy>外发消息、相册图片与导出的文字备份由你保管。清空账本不会删除这些副本。</Copy>
        </Dialog>
      )}
    </Paper>
  );
}
