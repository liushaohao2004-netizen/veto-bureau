import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import BookOpen from 'lucide-react-native/icons/book-open';
import { NumberText, Paper, Sheet, Squiggle } from '@/components/paper';
import { Action, Close, Copy } from '@/components/paper/Controls';
import { Heading } from '@/components/paper/Journal';
import { usePaper } from '@/theme/theme';
import { size, space, type } from '@/theme/tokens';

const sections = [
  {
    title: '递折与换算',
    lines: [
      '填入价格，自动换算工时和奶茶杯数。',
      '改时薪或奶茶单价，只影响新折子。',
      '可以自己批、面对面批，或请好友在线批。',
      '选「发图问朋友」，互传带码请示图和批复图，从相册「识图收折」或「识图收批复」。',
      '对方没装应用，就点「手动记下决定」。',
    ],
  },
  {
    title: '48 小时冷静柜',
    lines: [
      '放进冷静柜，48 小时后自动回到待批。',
      '可随时编辑、请好友帮批或提前放回待批。',
    ],
  },
  {
    title: '搭子在线互批',
    lines: [
      '在「好友」里用工号（DS-XXXXXX）加搭子。',
      '选「交给好友批」，对方盖章后自动回传。',
      '断网先存本机，联网后自动重试。',
    ],
  },
  {
    title: '心愿罐',
    lines: [
      '驳回后，省下的钱自动记入原心愿罐。',
      '左右滑动看心愿，点入账贴纸下的罐名改记。',
      '免费也能随时改心愿和目标，已攒金额不变。',
      '准奏只结案。两种批复都不会扣款或转账。',
    ],
  },
  {
    title: '20 枚印章与正式编制',
    lines: [
      '点印章可试两种印泥，确认后才换章。',
      '免费版含 2 枚基础章和 1 个心愿罐。',
      '入编解锁全部 20 枚章和多个心愿罐，还能自定义批语、换深夜纸色、分享无署名批复单。',
      '联网兑换，一码一用。编制终身绑定当前工号。',
    ],
  },
  {
    title: '本机隐私与备份',
    lines: [
      '薪资、私人账本和心愿罐金额只留本机。',
      '好友只见发给他的单张折子，配图需另选。',
      '在「审批局」导出 JSON 备份。文件含薪资，未加密，不含配图和账号凭证。',
      '换机用恢复码找回工号、好友和编制，再导入账本。恢复码只显示一次，请妥善保管。',
    ],
  },
];

const details = [
  '首次联网自动领工号。服务端保存昵称、头像底色、好友关系、验证语和备注。',
  '发出的折子同步双方标识、编号、商品、价格、分类、理由、时间和所选配图。批复同步裁决、批语、印章、角度和时间。',
  '服务端只存令牌、恢复码和兑换码的摘要，记录核销状态与绑定工号。换机后原设备退出，旧恢复码失效。',
  '切换工号会切换好友和来折，原工号的待批折子转回本地。恢复账本不会恢复审批关联。',
  '点击粘贴才读取剪贴板。带码图片和文字口令都能转发，请先核对发件人。分享时可隐藏工时，避免反推时薪。',
  '只读取选中的照片，识图在本机完成。清空本机不会删除云端记录、相册图片或已导出的备份。',
];

export default function Guide() {
  const c = usePaper();
  const [expanded, setExpanded] = useState(false);
  return (
    <Paper modal>
      <Heading title="使用说明" icon={BookOpen}
        action={<Close onClose={() => router.canGoBack() ? router.back() : router.replace('/')} />} />
      <View style={styles.list}>
        {sections.map(({ title, lines }, index) => (
          <Sheet key={title} style={styles.sheet}>
            <View style={styles.header}>
              <View style={styles.number}>
                <NumberText style={type.smallFigure}>{String(index + 1).padStart(2, '0')}</NumberText>
                <Squiggle width={space.action} />
              </View>
              <Text accessibilityRole="header" style={[type.section, { flex: 1, color: c.ink }]}>{title}</Text>
            </View>
            {lines.map(line => <Copy key={line}>{line}</Copy>)}
            {index === sections.length - 1 && (
              <View style={[styles.details, { borderTopColor: c.hairline }]}>
                <Action label={expanded ? '收起明细' : '隐私明细'} underline onPress={() => setExpanded(!expanded)} />
                {expanded && details.map(line => <Copy key={line} role="aside" muted>{line}</Copy>)}
              </View>
            )}
          </Sheet>
        ))}
      </View>
    </Paper>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.gap },
  sheet: { paddingHorizontal: space.pad, gap: space.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.inset, marginBottom: space.xs },
  number: { alignItems: 'center' },
  details: { borderTopWidth: size.line, marginTop: space.xs, gap: space.sm },
});
