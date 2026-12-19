export const MAX_FEN = 9_999_999_999;
export const DEFAULT_HOURLY_FEN = 5000;
export const DEFAULT_TEA_FEN = 1800;
export const DEFAULT_MONTH_MINUTES = 174 * 60;

// Parse digits before doing arithmetic so e.g. ¥1.15 cannot become 114 fen.
export function parseFen(text: string): number | null {
  const value = text.trim();
  if (!/^(?:[0-9]+(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const fen = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return fen >= 1 && fen <= MAX_FEN ? fen : null;
}

function requirePositive(value: number, max = MAX_FEN) {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new RangeError('请填写有效的金额和工时。');
  }
}

export function hourlyFen(monthlyFen: number, monthMinutes = DEFAULT_MONTH_MINUTES): number {
  requirePositive(monthlyFen);
  requirePositive(monthMinutes, 31 * 24 * 60);
  const rate = Math.round(monthlyFen * 60 / monthMinutes);
  if (rate === 0) throw new RangeError('换算出的时薪不足一分钱，请核对月薪和工时。');
  return rate;
}

export function convert(
  priceFen: number,
  rate = DEFAULT_HOURLY_FEN,
  teaFen = DEFAULT_TEA_FEN,
  targetFen?: number | null,
) {
  requirePositive(priceFen);
  requirePositive(rate, MAX_FEN * 60);
  requirePositive(teaFen);
  if (targetFen != null) requirePositive(targetFen);
  return {
    hours: (Math.round(priceFen * 10 / rate) / 10).toFixed(1),
    minutes: Math.round(priceFen * 60 / rate),
    cups: Math.round(priceFen * 10 / teaFen) / 10,
    percent: targetFen == null ? null : Math.round(priceFen * 1000 / targetFen) / 10,
  };
}

const offset = 8 * 60 * 60 * 1000;
export function beijingHour(ms: number) {
  return new Date(ms + offset).getUTCHours();
}

export function beijingYear(ms: number) {
  return new Date(ms + offset).getUTCFullYear();
}

export function isNight(ms: number) {
  const hour = beijingHour(ms);
  return hour >= 22 || hour < 3;
}

export function monthBounds(ms: number) {
  const date = new Date(ms + offset);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return {
    start: Date.UTC(year, month, 1) - offset,
    end: Date.UTC(year, month + 1, 1) - offset,
  };
}
