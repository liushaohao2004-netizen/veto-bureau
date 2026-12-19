import Svg, { Circle, G, Path } from 'react-native-svg';
import { usePaper } from '@/theme/theme';
import { size } from '@/theme/tokens';

// A little wooden stamp on a folded receipt. The yellow print deliberately misses the outline.
export function StampSketch({ width = 192 }: { width?: number }) {
  const c = usePaper();
  const handle = 'M-10 7 C-10 -7 -8 -10 -15 -24 C-25 -44 -13 -54 0 -54 C15 -54 25 -43 15 -24 C8 -11 10 -7 10 7 Z';
  const foot = 'M-35 20 Q-36 8 -27 7 Q-5 6 28 7 Q36 7 35 20 Z';
  return (
    <Svg width={width} height={width * 0.65} viewBox="0 0 200 130" accessible={false}>
      <G stroke={c.ink} strokeWidth={size.stroke} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <Path fill={c.sheet} d="M17 102 L59 60 L181 82 L145 119 L139 116 L133 118 L127 115 L120 116 L114 113 Z" />
        <Path d="M18 106 L113 117 L121 120 L128 119 L134 122 L140 120 L146 123 L175 93" />
        <Path strokeWidth={size.line} d="M130 85l30 5 M123 90l28 5 M128 98l19 3 M125 103l12 2 M46 80l-12 13 19 2" />
        <G transform="translate(81 69) rotate(-13)">
          <Path d={handle} fill={c.sticker} />
          <Path d={handle} transform="translate(3 2)" fill={c.butter} stroke="none" />
          <Path d={handle} />
          <Path stroke={c.sketchInk} strokeWidth={size.line} d="M14 -44l-6 11 M17 -40L6 -21 M15 -31L5 -14 M11 -19L5 -8 M10 -11L5 -2 M10 -5L5 4 M-13 -35q0 -7 6 -11" />
          <Path d="M-15 7Q-16 2 -12 1H12Q16 1 15 7" fill={c.sheet} />
          <Path d={foot} fill={c.sticker} />
          <Path d={foot} transform="translate(3 2)" stroke="none" fill={c.butter} />
          <Path d={foot} />
          <Path d="M-33 21v5h66v-5" fill={c.ink} />
          <Path stroke={c.sketchInk} strokeWidth={size.line} d="M13 18l6 -9 M18 18l6 -9 M23 18l6 -9 M28 18l5 -7" />
        </G>
        <Path d="M32 39l-9 -5 M36 33l-6 -11 M43 32l-1 -7 M128 32l14 -7 M130 40l8 1" />
        <Path d="M161 45v15 M153 52h16 M156 47l10 10 M156 57l10 -10" />
        <Circle cx={143} cy={63} r={1} /><Circle cx={151} cy={67} r={0.8} />
        <Path d="M9 114l38 4 M161 119l28 -1 M174 113l8 -1" />
      </G>
    </Svg>
  );
}

export function CoinSketch() {
  const c = usePaper();
  return (
    <Svg width={68} height={64} viewBox="0 0 68 64" accessible={false}>
      <G fill="none" stroke={c.ink} strokeLinecap="round" strokeWidth={size.stroke}>
        {[0, 1, 2].map(i => (
          <G key={i} transform={`translate(${i === 1 ? 3 : 0} ${-i * 7})`}>
            <Path d="M7 43v7c0 9 39 9 39 0v-7" fill={c.sheet} />
            <Path d="M7 43c0 -9 39 -9 39 0s-39 9-39 0Z" fill={c.sheet} />
            <Path strokeWidth={size.line} d="M29 51v4 M33 50v5 M37 49v5 M41 48v5" />
          </G>
        ))}
        <G transform="rotate(18 41 22)">
          <Circle cx={44} cy={24} r={15} fill={c.butter} stroke="none" />
          <Circle cx={41} cy={22} r={15} />
          <Circle cx={41} cy={22} r={12} strokeWidth={size.line} />
          <Path stroke={c.sketchInk} d="M36 16l5 6 5 -6 M37 22h8 M37 25h8 M41 22v4" />
        </G>
        <Path d="M9 12h10 M14 7v10 M55 45l4 -4 M56 50h7" />
      </G>
    </Svg>
  );
}
