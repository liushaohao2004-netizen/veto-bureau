import { strict as assert } from 'node:assert';
import test from 'node:test';
import { drumColumns } from '../src/components/motion/drum.ts';

test('首帧与同额重渲染直接显示目标数，不需任何滚动', () => {
  for (const [fen, amount] of [[0, '0'], [29900, '299'], [5, '0.05'], [1320, '13.20'], [9999999999, '99999999.99']]) {
    const columns = drumColumns(fen, amount);
    assert.equal(columns.map(column => column.digit).join(''), amount.replace('.', ''));
    assert.ok(columns.every(({digit, next}) => digit === next));
  }
});

test('从零增加到整百，只有新百位从零起转，重新挂载时百位直接显示一', () => {
  const update = drumColumns(0, '100');
  assert.deepEqual(update.filter(c => c.digit !== c.next), [
    { place: 4, order: 2, digit: 0, next: 1 },
  ]);
  assert.deepEqual(drumColumns(10000, '100')[0], { place: 4, order: 2, digit: 1, next: 1 });
});

test('整元、带角分与进位往返使用相同元位，延时从最右可见数字开始，小数点不占节拍', () => {
  assert.deepEqual(drumColumns(9900, '99.50'), [
    { place: 3, order: 3, digit: 9, next: 9 },
    { place: 2, order: 2, digit: 9, next: 9 },
    { place: 1, order: 1, digit: 0, next: 5 },
    { place: 0, order: 0, digit: 0, next: 0 },
  ]);
  assert.deepEqual(drumColumns(9950, '100'), [
    { place: 4, order: 2, digit: 0, next: 1 },
    { place: 3, order: 1, digit: 9, next: 0 },
    { place: 2, order: 0, digit: 9, next: 0 },
  ]);
  assert.deepEqual(drumColumns(10000, '99.01'), [
    { place: 3, order: 3, digit: 0, next: 9 },
    { place: 2, order: 2, digit: 0, next: 9 },
    { place: 1, order: 1, digit: 0, next: 0 },
    { place: 0, order: 0, digit: 0, next: 1 },
  ]);
});
