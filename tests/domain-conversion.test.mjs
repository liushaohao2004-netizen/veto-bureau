import { strict as assert } from 'node:assert';
import test from 'node:test';
import { parseFen, convert, hourlyFen, isNight, beijingHour, beijingYear, monthBounds } from '../src/domain/conversion.ts';

test('金额按十进制精确转分，拒绝科学记数、负数、零、超出范围和多余小数', () => {
  assert.equal(parseFen(' 1.15 '), 115);
  assert.equal(parseFen('22.1'), 2210);
  assert.equal(parseFen('12.'), 1200);
  assert.equal(parseFen('.01'), 1);
  assert.equal(parseFen('99999999.99'), 9999999999);
  for (const value of ['', '0', '1e4', '-1', '1.000', '100000000', '.', '1,000', '1 2', 'NaN']) {
    assert.equal(parseFen(value), null);
  }
});

test('按分钟折算月薪，小时保留一位，杯数和占比精确到十分位', () => {
  assert.equal(hourlyFen(870000, 10440), 5000);
  assert.equal(hourlyFen(1000000, 10440), 5747);
  assert.deepEqual(convert(1800), { hours: '0.4', minutes: 22, cups: 1, percent: null });
  assert.deepEqual(convert(59900, 5000, 1800, 300000),
    { hours: '12.0', minutes: 719, cups: 33.3, percent: 20 });
  assert.equal(convert(115, 100, 100, 100).hours, '1.2');
  assert.equal(convert(115, 100, 100, 100).percent, 115);
  assert.equal(convert(9999999999, 1).hours, '9999999999.0');
  for (const value of [0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => convert(123, value), RangeError);
    assert.throws(() => convert(123, 5000, value), RangeError);
    assert.throws(() => convert(123, 5000, 1800, value), RangeError);
    assert.throws(() => hourlyFen(50000, value), RangeError);
  }
  assert.throws(() => hourlyFen(1, 10440), RangeError);
});

test('按北京时间判断跨午夜深夜与跨年、闰月边界，不依赖系统时区', () => {
  const start = Date.parse('2026-12-31T14:00:00Z');
  const end = Date.parse('2026-12-31T19:00:00Z');
  assert.equal(isNight(start - 1), false);
  assert.equal(isNight(start), true);
  assert.equal(isNight(end - 1), true);
  assert.equal(isNight(end), false);
  assert.equal(beijingHour(end), 3);
  assert.equal(beijingYear(start), 2026);
  assert.equal(beijingYear(end), 2027);
  assert.deepEqual(monthBounds(start), { start: Date.parse('2026-11-30T16:00:00Z'), end: Date.parse('2026-12-31T16:00:00Z') });
  assert.deepEqual(monthBounds(Date.parse('2024-02-29T23:59:59+08:00')), {
    start: Date.parse('2024-01-31T16:00:00Z'), end: Date.parse('2024-02-29T16:00:00Z'),
  });
});
