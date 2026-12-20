import { useMemo, useRef, useState, type ReactNode, type ComponentRef, type RefObject } from 'react';
import { View, Text, Image, PixelRatio, Share, useWindowDimensions } from 'react-native';
import Svg, { Path, Polyline } from 'react-native-svg';
import * as Clipboard from 'expo-clipboard';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { useLedger } from '@/db/context';
import { replyText } from '@/db/slips';
import type { Slip } from '@/db/types';
import { encodeQrMessage, parseQrOrText } from '@/domain/protocol';
import { codeBottom, codeLabelHeight, codeRight, receiptCode } from '@/domain/receiptCode';
import { exactVerdictPng, verdictSubtitle, verdictWidth } from '@/domain/verdict';
import { officers } from '@/domain/officers';
import { usePaper } from '@/theme/theme';
import { dark, depth, light, size, space, type } from '@/theme/tokens';
import { Seal } from './motion';
import { CapsuleButton } from './paper';
import { Action, Choices, Copy, MenuRow, Notice, styles, useJob } from './paper/Controls';
import { money } from './paper/Journal';
import { dateLabel } from './Product';

const png = {
  measure: (uri: string) => Image.getSize(uri),
  async resize(uri: string, size: { width: number; height: number }) {
    const context = ImageManipulator.manipulate(uri);
    try {
      const image = await context.resize(size).renderAsync();
      try {
        return (await image.saveAsync({ format: SaveFormat.PNG })).uri;
      } finally {
        image.release();
      }
    } finally {
      context.release();
    }
  },
  discard(uri: string) {
    // Only the manipulator's temporary copy is owned by expo-file-system.
    const copy = new File(uri);
    if (copy.exists) copy.delete();
  },
};

function caseNumber(slip: Slip) {
  if (slip.origin === 'guest') return '异地来折 · 对方留存';
  if (slip.origin === 'demo') return '体验专用 · 不计入账本';
  if (!slip.case_no) return '待批 · ' + dateLabel(slip.created_ms);
  return '剁审字〔' + slip.case_year + '〕第 ' + String(slip.case_no).padStart(3, '0') + ' 号';
}

type Code = ReturnType<typeof receiptCode>;

function ReceiptMark({ code, request, tall, dp }: { code: Code; request: boolean; tall: boolean; dp: number }) {
  const c = usePaper();
  const { edge, path } = code;
  const mid = Math.floor(edge / 2);
  return (
    <View style={{ position: 'absolute', right: codeRight * dp, bottom: codeBottom(tall) * dp }}>
      {/* Svg truncates numeric dp dimensions. Let Yoga preserve the exact physical pixel grid. */}
      <View style={{ width: edge * dp, height: edge * dp, backgroundColor: light.sticker }}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${edge} ${edge}`}>
          <Path d={path} fill={dark.paper} />
          <Polyline
            points={`3,12 3,3 ${mid},2 ${edge - 3},3 ${edge - 2},${mid} ${edge - 3},${edge - 3} ${mid},${edge - 2} 3,${edge - 3} 2,${mid} 3,16`}
            fill="none" stroke={light.secondary} strokeWidth={1.5} strokeLinecap="round" />
        </Svg>
      </View>
      <Text allowFontScaling={false} style={[type.label, {
        height: codeLabelHeight * dp, lineHeight: codeLabelHeight * dp, fontSize: 26 * dp,
        letterSpacing: 5 * dp, textAlign: 'center', includeFontPadding: false, color: c.secondary,
      }]}>{request ? '识图收折' : '识图收批复'}</Text>
    </View>
  );
}

function Document({
  slip,
  code,
  showHours,
  tall,
  target,
  ready,
}: {
  slip: Slip;
  code: Code | null;
  showHours: boolean;
  tall: boolean;
  target: RefObject<ComponentRef<typeof View> | null>;
  ready: () => void;
}) {
  const { lifetime } = useLedger();
  const c = usePaper();
  const request = slip.status === 'pending';
  const veto = slip.status === 'vetoed';
  const title = request ? '请示' : veto ? '驳回' : '准奏';
  const note = request ? slip.reason || '这笔钱，花还是不花？' : slip.comment || '已阅。';
  const signer = slip.officer
    ? officers[slip.officer]
    : slip.method === 'proxy'
    ? '远程代批'
    : slip.method === 'face'
    ? '当面批阅'
    : '异地批复';
  const dp = 1 / PixelRatio.get();
  const h = tall ? 1920 : 1440;
  const view = useWindowDimensions();
  const w = Math.min(
    view.width - space.side * 2,
    size.content - 2 * space.side,
    (view.height * 0.63 * verdictWidth) / h,
  );
  const scale = w / (verdictWidth * dp);
  function line(value: ReactNode, px: number, lines = 1, soft = false, bold = true) {
    return (
      <Text
        adjustsFontSizeToFit
        numberOfLines={lines}
        allowFontScaling={false}
        style={[
          bold ? type.title : type.body,
          {
            fontSize: px * dp,
            lineHeight: px * 1.3 * dp,
            color: soft ? c.secondary : c.ink,
            includeFontPadding: false,
          },
        ]}
      >
        {value}
      </Text>
    );
  }
  return (
    <View
      style={{
        width: w,
        height: (w * h) / verdictWidth,
        alignSelf: 'center',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: c.sticker,
        ...depth(c, 'sticker'),
      }}
    >
      <View style={{ width: verdictWidth * dp, height: h * dp, transform: [{ scale }] }} collapsable={false}>
        <View
          ref={target}
          onLayout={ready}
          collapsable={false}
          style={{
            width: verdictWidth * dp,
            height: h * dp,
            paddingHorizontal: 76 * dp,
            paddingVertical: codeBottom(tall) * dp,
            backgroundColor: c.sticker,
            justifyContent: 'space-between',
          }}
        >
          <View style={{ gap: 20 * dp }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              {line(request ? '消费请示折' : '消费批复单', 52)}
              <Text
                allowFontScaling={false}
                style={[
                  type.micro,
                  { fontSize: 32 * dp, lineHeight: 48 * dp, letterSpacing: dp, color: c.warmInk },
                ]}
              >
                {caseNumber(slip)}
              </Text>
            </View>
            <View
              style={{
                height: 16 * dp,
                borderTopWidth: 8 * dp,
                borderBottomWidth: 3 * dp,
                borderColor: c.vermilionSeal,
              }}
            />
          </View>
          <View style={{ gap: (tall ? 50 : 24) * dp }}>
            {line(slip.title, 54, 2)}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              {line(title, tall ? 272 : 240)}
              {request ? (
                <View style={{ width: 300 * dp }}>
                  {line('等你落章', 54)}
                  {line('请回复驳回或准奏', 34, 2, true, false)}
                </View>
              ) : (
                <Seal
                  decision={veto ? 'vetoed' : 'approved'}
                  angle={slip.angle_deg ?? 0}
                  size={(tall ? 310 : 286) * dp}
                  seal={slip.seal ?? 'standard'}
                  proxy={slip.method === 'proxy'}
                />
              )}
            </View>
          </View>
          <View style={{ gap: 10 * dp }}>
            {line((request ? '申请 ' : veto ? '省下 ' : '花费 ') + money(slip.price_fen), 110)}
            {line(verdictSubtitle(slip, showHours), 58)}
          </View>
          <View style={code ? {
            minHeight: (code.edge + codeLabelHeight + 24) * dp,
            paddingRight: (code.edge + 32) * dp, justifyContent: 'space-between', gap: 14 * dp,
            borderTopWidth: 3 * dp, borderColor: c.hairline, paddingTop: 21 * dp,
          } : { display: 'contents' }}>
            <View style={code ? { gap: 14 * dp } : {
              gap: 20 * dp, borderTopWidth: 3 * dp, borderColor: c.hairline, paddingTop: 26 * dp,
            }}>
              {line(request ? '申请人陈述' : signer + ' · 批注', 34, 1, true, false)}
              {line(note, [...note].length > 60 ? (code ? 27 : 35) : 48, code ? 7 : tall ? 6 : 4)}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              {line('个人消费模拟 · 仅供娱乐', code ? 26 : 31, 1, true, false)}
              {!lifetime && line('剁手审批局', code ? 28 : 34, 1, true)}
            </View>
          </View>
          {code && <ReceiptMark {...{ code, request, tall, dp }} />}
        </View>
      </View>
    </View>
  );
}

export function Verdict({ slip, requestText }: { slip: Slip; requestText?: string }) {
  const request = slip.status === 'pending';
  const guest = slip.origin === 'guest';
  const reply = guest && !slip.cloud_id && slip.request_id && slip.request_crc &&
    (slip.status === 'approved' || slip.status === 'vetoed') ? replyText(slip) : null;
  const legacy = request && slip.origin === 'own' && !slip.sync_state ? requestText : reply;
  const code = useMemo(() => legacy ? receiptCode(encodeQrMessage(parseQrOrText(legacy))) : null, [legacy]);
  const [tall, setTall] = useState(false);
  const [hide, setHide] = useState(true);
  const [ready, setReady] = useState(false);
  const target = useRef<ComponentRef<typeof View>>(null);
  const { busy, run, message, setMessage } = useJob();
  const height = tall ? 1920 : 1440;
  const name = request ? '请示图' : '批复单';
  function output(save: boolean) {
    void run(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const original = await captureRef(target, {
        format: 'png',
        fileName: '剁手' + name + '-',
        result: 'tmpfile',
        width: verdictWidth,
        height,
      });
      let shared = false;
      let uri = original;
      try {
        uri = await exactVerdictPng(original, height, png);
        if (uri !== original) releaseCapture(original);
        if (save) {
          try {
            const permission = await MediaLibrary.requestPermissionsAsync(true);
            if (permission.granted) {
              await MediaLibrary.Asset.create(uri);
              setMessage('已存到相册 · 1080 × ' + height + ' 像素');
              return;
            }
          } catch {
            /* A limited host may have no MediaStore access. */
          }
          setMessage('已转系统分享');
        }
        try {
          if (!(await Sharing.isAvailableAsync())) throw new Error('无图片分享应用');
          await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: '分享' + name });
          shared = true;
        } catch {
          setMessage('已转文字分享');
          await Share.share({
            message:
              name +
              ' · ' +
              slip.title +
              ' ' +
              money(slip.price_fen) +
              '\n' +
              (request ? slip.reason : (slip.status === 'vetoed' ? '驳回' : '准奏') + ' · ' + slip.comment) +
              '\n个人消费模拟 · 仅供娱乐',
          });
        }
      } finally {
        // Some Android share targets read their granted URI after the chooser exits.
        const release = () => {
          if (uri === original) releaseCapture(original);
          else png.discard(uri);
        };
        if (shared) setTimeout(release, 60_000);
        else release();
      }
    });
  }
  return (
    <View style={{ gap: space.sm }}>
      {!!slip.cloud_id && (
        <Copy role="row" style={[styles.inset, { marginBottom: space.sm }]}>
          {guest ? '批复已回传给 ' + slip.friend_name : slip.friend_name + ' 已批阅'}
        </Copy>
      )}
      <Document
        key={height}
        {...{ slip, target, tall, code }}
        ready={() => setReady(true)}
        showHours={!hide}
      />
      <View pointerEvents={busy ? 'none' : 'auto'} style={[styles.inset, { gap: space.xs }]}>
        <Choices
          options={{ square: '小红书 3:4', long: '竖屏 9:16' }}
          value={tall ? 'long' : 'square'}
          onChange={(value) => {
            if ((value === 'long') !== tall) {
              setMessage('');
              setReady(false);
              setTall(value === 'long');
            }
          }}
        />
        {!guest && (
          <MenuRow
            label="隐藏工时"
            toggle={hide}
            onPress={() => {
              setMessage('');
              setHide(!hide);
            }}
          />
        )}
        <Notice message={message} />
        <View style={[styles.line, { justifyContent: 'space-around' }]}>
          <Action label="存到相册" disabled={busy || !ready} onPress={() => output(true)} underline />
          <CapsuleButton label={'分享' + name} disabled={busy || !ready} onPress={() => output(false)} />
        </View>
        {reply && (
          <Action
            label="复制文字口令"
            disabled={busy}
            onPress={() => run(async () => {
              if (!await Clipboard.setStringAsync(reply)) throw new Error('复制失败');
              setMessage('口令已复制');
            })}
          />
        )}
      </View>
    </View>
  );
}
