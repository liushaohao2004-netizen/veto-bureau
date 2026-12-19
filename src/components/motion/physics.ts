import { motion, space } from '@/theme/tokens';

function spring(response: number, dampingRatio: number) {
  const omega = 2 * Math.PI / response;
  return { mass: 1, stiffness: omega ** 2, damping: 2 * omega * dampingRatio };
}

export const springs = {
  press: spring(0.30, 0.70),
  release: spring(0.56, 0.80),
  drum: spring(0.66, 0.58),
  paper: { mass: 1, stiffness: 220, damping: 18 },
};
export const timings = { cancel: 320, gradient: 140, stagger: 35, droplets: 460 };

export function resistedDistance(y: number) {
  'worklet';
  return Math.sign(y) * 110 * (1 - 1 / (1 + 0.6 * Math.abs(y) / 110));
}

export function nearestTurn(start: number, digit: number, direction: number) {
  'worklet';
  const whole = Math.round(start);
  const delta = ((digit - whole) % 10 + 10) % 10;
  return whole + (delta === 5 ? 5 * direction : delta > 5 ? delta - 10 : delta);
}

const impact = { travel: 0.05, zoom: 0.045, tilt: 0.012 };

export function impactBounds(width: number, height: number) {
  const unit = Math.min(width, height * 0.6);
  // Bound the lowest corner under translation, zoom and rotation (sin θ ≤ θ).
  const travel = unit * impact.travel + height / 2 * impact.zoom
    + width / 2 * (1 + impact.zoom) * impact.tilt;
  return { unit, clearance: Math.ceil(travel) + space.inset };
}

export function stampLayout(width: number) {
  const diameter = Math.min(104, Math.round(width * 0.24));
  // The approaching seal expands to 1.45×. The row gap and sheet padding absorb the tilt.
  return { diameter, slot: Math.ceil(diameter * 1.5) };
}

export function impactTransform(ms: number, unit: number) {
  'worklet';
  const t = ms / 1000;
  const a = Math.min(1, Math.max(0, (motion.shakeMs - ms) / 40));
  const blend = a * a * (3 - 2 * a);
  const envelope = Math.exp(-7.5 * t) * blend;
  const amplitude = unit * impact.travel * envelope;
  return [
    { translateX: amplitude * 0.55 * Math.sin(83 * t + 0.6) },
    { translateY: amplitude * Math.cos(61 * t) },
    { scale: 1 + impact.zoom * Math.exp(-9 * t) * blend },
    { rotate: impact.tilt * envelope * Math.sin(47 * t) + 'rad' },
  ];
}

export function rebound(ms: number) {
  'worklet';
  const t = ms / 1000;
  const q = Math.exp(-16 * t) * Math.cos(38 * t);
  return [
    { translateY: t < 0.22 ? -7 * Math.sin(Math.PI * t / 0.22) * Math.exp(-6 * t) : 0 },
    { scaleX: 1 + 0.06 * q },
    { scaleY: 1 - 0.10 * q },
  ];
}
