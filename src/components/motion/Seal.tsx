import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import type { SealKey } from '@/db/types';
import { usePaper } from '@/theme/theme';
import { type } from '@/theme/tokens';

export type Decision = 'vetoed' | 'approved';
export const sealNames: Record<SealKey, string> = {
  standard: '公文方章', jade: '鎏金玉玺', steel: '复古钢印', cat: '猫爪章',
  void: '财务作废章', post: '旧邮戳', plum: '梅花印',
};

const serration = Array.from({ length: 84 }, (_, i) => {
  const a = (i * Math.PI) / 42;
  const r = i % 2 ? 54 : 58;
  return (i ? 'L' : 'M') + (60 + Math.cos(a) * r).toFixed(1) + ' ' + (60 + Math.sin(a) * r).toFixed(1);
}).join('') + 'Z';

const grain = Array.from({ length: 82 }, (_, i) =>
  'M' + ((i * 73) % 108 + 6) + ' ' + ((i * i * 13 + i * 31) % 105 + 8) + 'l' + (i % 4 + 1) + ' -.7'
).join('');

function Die({ seal, color }: { seal: string; color: string }) {
  const c = usePaper();
  switch (seal) {
    case 'jade':
      return <>
        <Rect x="6" y="6" width="108" height="108" rx="13" strokeWidth="8" />
        <Rect x="6" y="6" width="108" height="108" rx="13" stroke={c.butter} strokeWidth="2" />
        <Path d="M15 38V27H28V15H43M77 15H92V27H105V38M15 82V93H28V105H43M77 105H92V93H105V82" />
        <Path d="M35 27H49L60 17L71 27H85M35 93H49L60 103L71 93H85" />
      </>;
    case 'steel':
      return <>
        <Path d={serration} strokeWidth="2.4" fill={color} fillOpacity={0.10} />
        <Circle cx="60" cy="60" r="50" strokeWidth="3" />
        <Circle cx="60" cy="60" r="45" strokeWidth="1.7" strokeDasharray="1 4" />
        <Path d="M35 34H85M35 86H85" strokeWidth="2" />
      </>;
    case 'cat':
      return <>
        <Path d="M7 57Q1 31 9 9L36 25Q60 19 84 25L111 9Q119 31 113 57C128 128 -8 128 7 57Z" strokeWidth="4" />
        <Path d="M16 24L25 30L16 35ZM104 24L95 30L104 35Z" fill={color} />
        <Path d="M50 39Q60 18 70 39Q71 43 60 41Q49 43 50 39Z" fill={color} />
        <Path d="M44 33l-1 -2M54 26v-2M66 26v-2M76 33l1 -2" strokeWidth="5" strokeLinecap="round" />
      </>;
    case 'void':
      return <>
        <Rect x="5" y="17" width="110" height="86" rx="3" strokeWidth="5" />
        <Path d="M7 41H113M7 79H113" strokeWidth="2" />
        <Path d="M15 29H105M15 91H24M96 91H105" strokeWidth="10" strokeDasharray="2 4" />
      </>;
    case 'post':
      return <>
        <Circle cx="60" cy="60" r="52" strokeWidth="4" />
        <Circle cx="60" cy="60" r="45" strokeWidth="2" strokeDasharray="5 4" />
        <Path d="M4 38H116M4 82H116M37 30Q49 21 60 28T83 25" strokeLinecap="round" />
      </>;
    case 'plum':
      return <>
        <Path d="M35 25C32 -3 88 -3 85 25C115 15 131 62 108 69C125 104 82 124 60 103C38 124 -5 104 12 69C-11 62 5 15 35 25Z" strokeWidth="4" />
        <Path d="M60 13V21M45 21L50 26M75 21L70 26M14 48L20 50M106 48L100 50M25 87L31 83M95 87L89 83" strokeLinecap="round" />
      </>;
    default:
      return <>
        <Path d="M14 10L103 9Q113 9 113 18L112 100Q113 110 103 110L16 111Q7 111 7 102L6 20Q6 10 14 10Z" strokeWidth="5" />
        <Rect x="14" y="17" width="92" height="86" rx="4" strokeWidth="1.7" />
        <Path d="M22 31H52L60 24L68 31H98M22 84H98" strokeWidth="2.5" />
      </>;
  }
}

export function Seal({ decision, angle = 0, seal = 'standard', size = 118, proxy = false }: {
  decision: Decision; angle?: number; seal?: string; size?: number; proxy?: boolean;
}) {
  const c = usePaper();
  const color = decision === 'vetoed' ? c.vermilionSeal : c.green;
  const title = decision === 'vetoed' ? '驳回' : '准奏';
  const caption = proxy ? '远程代批章'
    : seal === 'void' ? (decision === 'vetoed' ? '财务作废' : '财务核准')
    : '剁手审批局';
  const factor = size / 120;
  const fontSize = (seal === 'standard' ? 38 : seal === 'void' ? 32 : 34) * factor;
  const captionY = seal === 'plum' || seal === 'cat' ? 77 : seal === 'jade' ? 76 : 86;
  return (
    <View accessible accessibilityLabel={title + '，' + caption}
      style={{ width: size, height: size, transform: [{ rotate: angle + 'deg' }] }}>
      <Svg width={size} height={size} viewBox="0 0 120 120" style={StyleSheet.absoluteFill}>
        <G stroke={color} strokeWidth={3} fill="none" strokeLinejoin="round">
          <Die seal={seal} color={color} />
        </G>
      </Svg>
      <Text allowFontScaling={false} style={[styles.stamp, {
        color, fontSize, lineHeight: 44 * factor, top: (seal === 'cat' ? 38 : 36) * factor,
      }]}>{title}</Text>
      <Text allowFontScaling={false} style={[styles.stamp, {
        color, fontSize: 10 * factor, letterSpacing: factor, lineHeight: 13 * factor, top: captionY * factor,
      }]}>{caption}</Text>
      <Svg width={size} height={size} viewBox="0 0 120 120" style={StyleSheet.absoluteFill}>
        <Path d={grain} strokeWidth="1.2" stroke={c.paper} strokeOpacity={0.30} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  stamp: { ...type.title, position: 'absolute', left: 0, right: 0, textAlign: 'center', includeFontPadding: false },
});
