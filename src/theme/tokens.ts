import type { TextStyle, ViewStyle } from 'react-native';

const grounds = {
  sage: '#97A59A', clay: '#D3A48C', dusk: '#9DAAB4', plum: '#B7A0AB',
  straw: '#E9D08A', olive: '#AEAA82', dark: '#38332C',
};
export type PlateGround = keyof typeof grounds;

export const light = {
  paper: '#F0EAD8', sheet: '#F7F5EC', sticker: '#FDFCF7', hairline: '#D9D2BD',
  ink: '#222322', warmInk: '#38332C', secondary: '#696457', faint: '#ABA38C',
  butter: '#F8E098', green: '#218871', vermilionSeal: '#C83E2B',
  plate: grounds, plateInk: '#222322', plateLight: '#F7F5EC', plateDark: '#554E43',
  stickerEdge: 'rgba(34,35,34,0.07)', plateEdge: 'rgba(34,35,34,0.14)',
  shadow: 'rgba(56,51,44,0.16)', contact: 'rgba(56,51,44,0.06)',
  sketchInk: '#222322', veil: 'rgba(38,31,19,0.38)',
  heroShadow: 'rgba(56,51,44,0.20)',
};
export type Palette = typeof light;

export const dark: Palette = {
  ...light,
  sketchInk: '#38270F', veil: 'rgba(17,14,10,0.64)',
  paper: '#181612', sheet: '#221F1A', sticker: '#2B2721', hairline: '#3A352C',
  ink: '#F2ECE0', warmInk: '#D8CFC0', secondary: '#A9A08E', faint: '#756D5E',
  butter: '#C9A84C', green: '#38B296', vermilionSeal: '#E05A47',
  stickerEdge: 'rgba(242,236,224,0.07)', shadow: 'rgba(17,14,10,0.46)',
  contact: 'rgba(17,14,10,0.24)', heroShadow: 'rgba(17,14,10,0.54)',
};

export const palettes = { light, dark };
// Keep the active thumb light against bottle green on both paper colours.
export const switchOn = { thumb: light.sticker, track: light.green };
export const space = {
  xxs: 2, xs: 4, sm: 7, inset: 10, gap: 12, head: 14, pad: 16,
  note: 18, side: 20, action: 24, section: 26, wide: 32, air: 40,
};
export const radius = {
  tiny: 5, row: 6, plate: 8, large: 10, note: 14, sticker: 18, sheet: 20, pill: 999,
};
export const size = {
  content: 560, compact: 402, touch: 48, capsule: 56, row: 62, emblem: 40,
  icon: 20, stroke: 1.75, wave: 22, waveHeight: 6, line: 1, edge: 0.7,
  tabRule: 1.4, indicator: 1.5, ruler: 4, plate: 92, compactPlate: 84, detailPlate: 136,
};
export const effect = { pressed: 0.72, pressScale: 0.985, disabled: 0.54, plateAngle: -3 };
export const motion = {
  holdMs: 650, fallMs: 260, shakeMs: 260, creditMs: 950, previewMs: 1250,
  minAngle: -8, maxAngle: 6, drumStepMs: 45, peek: 12, dragThreshold: 18,
};

const serif = { fontFamily: 'serif', fontWeight: '700' } as const;
const sans = { fontFamily: 'sans-serif' };
const tabular: TextStyle = { fontVariant: ['tabular-nums'] };
const mono: TextStyle = { ...tabular, fontFamily: 'monospace', fontWeight: '700' };
export const type = {
  cover: { ...serif, fontSize: 57, lineHeight: 74 },
  display: { ...serif, ...tabular, fontSize: 52, lineHeight: 66 },
  compactDisplay: { ...serif, ...tabular, fontSize: 46, lineHeight: 58 },
  detail: { ...serif, fontSize: 31, lineHeight: 40 },
  title: { ...serif, fontSize: 22, lineHeight: 29 },
  section: { ...serif, fontSize: 20, lineHeight: 26 },
  button: { ...serif, fontSize: 18, lineHeight: 24 },
  row: { ...serif, fontSize: 16, lineHeight: 21 },
  note: { ...serif, fontSize: 18, lineHeight: 24 },
  body: { ...sans, fontSize: 15, lineHeight: 23 },
  aside: { ...sans, fontSize: 14, lineHeight: 21 },
  caption: { ...sans, fontSize: 13, lineHeight: 19, letterSpacing: 0.5 },
  label: { ...sans, fontWeight: '500', fontSize: 12, lineHeight: 17, letterSpacing: 0.5 },
  micro: { ...mono, fontSize: 10, lineHeight: 14, letterSpacing: 1.3 },
  tab: { ...sans, fontSize: 10.5, lineHeight: 15, fontWeight: '500' },
  active: { fontWeight: '700' },
  figure: { ...serif, ...tabular, fontSize: 22, lineHeight: 29 },
  smallFigure: { ...serif, ...tabular, fontSize: 14, lineHeight: 19 },
  tabular,
} satisfies Record<string, TextStyle>;

export function depth(c: Palette, layer: 'sticker' | 'plate' | 'hero' | 'tiny'): ViewStyle {
  if (layer === 'sticker') {
    return { boxShadow: [
      { offsetX: 0, offsetY: 7, blurRadius: 12, color: c.shadow },
      { offsetX: 0, offsetY: 1, blurRadius: 1.5, color: c.contact },
    ] };
  }
  const [offsetY, blurRadius] = ({ tiny: [1.5, 2.5], plate: [3, 5], hero: [6, 9] } as const)[layer];
  return { boxShadow: [{ offsetX: 0, offsetY, blurRadius, color: layer === 'hero' ? c.heroShadow : c.shadow }] };
}
