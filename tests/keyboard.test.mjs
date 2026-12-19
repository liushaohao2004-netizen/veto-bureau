import { strict as assert } from 'node:assert';
import test from 'node:test';
import { keyboardLayout } from '../src/components/paper/keyboardLayout.ts';

const screen = { windowHeight: 905, layoutHeight: 905, top: 72, bottom: 24 };
const keyboard = { height: 312, screenY: 569 };

test('全面屏键盘上沿含导航栏，窗口未缩小时补足实际遮挡，收起后清零', () => {
  assert.deepEqual(keyboardLayout(screen, keyboard), { inset: 336, availableHeight: 497 });
  assert.deepEqual(keyboardLayout(screen, undefined), { inset: 0, availableHeight: 833 });
});

test('独立弹窗已缩窗或部分缩窗时，不重复扣除键盘高度', () => {
  for (const layoutHeight of [905, 810, 670, 569]) {
    assert.deepEqual(keyboardLayout({ ...screen, layoutHeight }, keyboard),
      { inset: layoutHeight - 569, availableHeight: 497 });
  }
  const resized = { ...screen, windowHeight: 569, layoutHeight: 569 };
  assert.equal(keyboardLayout(resized, keyboard).inset, 0);
});

test('键盘切换高度、坐标缺失或异常时，正文仍有可用空间', () => {
  assert.equal(keyboardLayout(screen, { height: 380, screenY: 501 }).inset, 404);
  assert.equal(keyboardLayout(screen, { height: 320, screenY: 0 }).inset, 320);
  assert.equal(keyboardLayout(screen, { height: 312, screenY: 5 }).inset, 336);
  assert.deepEqual(keyboardLayout(screen, { height: 1200, screenY: 1 }),
    { inset: 613, availableHeight: 220 });
});
