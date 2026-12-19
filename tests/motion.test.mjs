import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { motion, space } from '../src/theme/tokens.ts';

// Node 24 直接加载 TypeScript，补齐 Metro 的这一条路径别名。
const alias = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/theme/tokens') return next(new URL('../src/theme/tokens.ts', import.meta.url).href, context);
    return next(specifier, context);
  },
});
const { nearestTurn, resistedDistance, impactBounds, impactTransform, rebound, stampLayout, springs, timings } =
  await import('../src/components/motion/physics.ts').finally(() => alias.deregister());

function close(actual, expected, tolerance = 1e-7) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} 与预期 ${expected} 的偏差超过 ${tolerance}`);
}

test('滚筒跨零和多圈时选最近的数字，恰好半圈时跟随金额方向', () => {
  for (let start = -100; start <= 100; start++) {
    for (let digit = 0; digit <= 9; digit++) {
      for (const direction of [-1, 1]) {
        const target = nearestTurn(start, digit, direction);
        assert.equal((target % 10 + 10) % 10, digit);
        assert.ok(Math.abs(target - start) <= 5);
        if (Math.abs(target - start) === 5) assert.equal(Math.sign(target - start), direction);
      }
    }
  }
  assert.equal(nearestTurn(9.6, 0, 1), 10);
  assert.equal(nearestTurn(-9.6, 9, -1), -11);
});

test('叠卡拖动上下对称，阻力逐渐增大，极限小于 110 dp', () => {
  let last = -1;
  for (let y = 0; y <= 1000; y++) {
    const distance = resistedDistance(y);
    assert.equal(distance, -resistedDistance(-y));
    assert.ok(distance > last && distance < 110);
    if (y > 1) assert.ok(distance - last < last - resistedDistance(y - 2));
    last = distance;
  }
  close(resistedDistance(110), 41.25);
});

test('蓄力、落章、入账与预览的时间点，以及三组弹簧参数符合规范', () => {
  assert.deepEqual([motion.holdMs - motion.fallMs, motion.holdMs, motion.holdMs + motion.shakeMs,
    motion.creditMs, motion.previewMs], [390, 650, 910, 950, 1250]);
  assert.deepEqual([timings.gradient, timings.cancel, timings.stagger, motion.drumStepMs], [140, 320, 35, 45]);
  assert.deepEqual([motion.peek, motion.dragThreshold, motion.minAngle, motion.maxAngle], [12, 18, -8, 6]);
  assert.deepEqual(springs.paper, { mass: 1, stiffness: 220, damping: 18 });
  for (const [key, k, c] of [
    ['press', 438.64908449, 29.32153143], ['release', 125.88781124, 17.95195802],
    ['drum', 90.62997613, 11.04317418],
  ]) {
    assert.equal(springs[key].mass, 1);
    close(springs[key].stiffness, k);
    close(springs[key].damping, c);
  }
});

test('落章全程折子下沿与固定按钮至少相隔 10 dp，长批语也不遮挡', () => {
  for (const width of [308, 320, 360, 393, 412, 560]) {
    for (const height of [270, 410, 560, 900, 1280]) {
      const { unit, clearance } = impactBounds(width, height);
      for (let ms = 0; ms <= motion.shakeMs; ms++) {
        const [, { translateY }, { scale }, { rotate }] = impactTransform(ms, unit);
        const tilt = Math.abs(parseFloat(rotate));
        const bottom = translateY + scale * (height * Math.cos(tilt) + width * Math.sin(tilt)) / 2;
        assert.ok(height / 2 + clearance - bottom >= 10, `${width}×${height}，${ms} ms`);
      }
    }
  }
});

test('窄屏到宽屏的预落章和回弹都在纸内，不侵入左侧批注', () => {
  for (const width of [308, 320, 360, 393, 412, 560]) {
    const { diameter, slot } = stampLayout(width);
    const horizontalRoom = slot / 2 + space.inset;
    const verticalRoom = slot / 2 + space.pad;
    for (let angle = motion.minAngle; angle <= motion.maxAngle; angle++) {
      const cos = Math.cos(angle * Math.PI / 180);
      const sin = Math.abs(Math.sin(angle * Math.PI / 180));
      const approach = diameter / 2 * 1.45 * (cos + sin);
      assert.ok(approach < Math.min(horizontalRoom, verticalRoom));
      for (let ms = 0; ms <= motion.shakeMs; ms++) {
        const [{ translateY }, { scaleX }, { scaleY }] = rebound(ms);
        const rx = diameter / 2 * scaleX;
        const ry = diameter / 2 * scaleY + Math.abs(translateY);
        assert.ok(rx * cos + ry * sin < horizontalRoom);
        assert.ok(rx * sin + ry * cos < verticalRoom);
      }
    }
  }
});

test('落章碰撞形变，220 ms 回到纸面，最后 40 ms 震屏平滑归零', () => {
  assert.equal(rebound(0)[1].scaleX, 1.06);
  assert.equal(rebound(0)[2].scaleY, 0.9);
  assert.ok(rebound(110)[0].translateY < 0);
  assert.equal(rebound(220)[0].translateY, 0);
  for (const [ms, x, y, scale, angle] of [
    [0, 4.65830041, 15, 1.045, 0],
    [100, 1.95249033, 6.96694684, 1.01829563, -0.00566796],
    [240, 0.67847540, -0.59744372, 1.00259482, -0.00095195],
    [260, 0, 0, 1, 0], [600, 0, 0, 1, 0],
  ]) {
    const [tx, ty, zoom, rotation] = impactTransform(ms, 300);
    close(tx.translateX, x);
    close(ty.translateY, y);
    close(zoom.scale, scale);
    assert.match(rotation.rotate, /rad$/);
    close(parseFloat(rotation.rotate), angle);
  }
});

for (const [name, duration, peak, minRms, peakWindow] of [
  ['stamp_thud', 235, 0.96, 0.190, [0, 2]],
  ['coin_tick', 270, 0.88, 0.145, [0, 4]],
  ['paper_flip', 275, 0.84, 0.125, [65, 100]],
]) {
  test(`${name} 离线音轨为 44.1 kHz 单声道 PCM，首尾归零，峰值与 RMS 达标且不削波`, () => {
    const wav = readFileSync(new URL(`../assets/audio/${name}.wav`, import.meta.url));
    const text = (start, length) => wav.toString('ascii', start, start + length);
    assert.equal(text(0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(4), wav.length - 8);
    assert.equal(text(8, 8), 'WAVEfmt ');
    assert.equal(wav.readUInt32LE(16), 16);
    assert.equal(wav.readUInt16LE(20), 1);
    assert.equal(wav.readUInt16LE(22), 1);
    assert.equal(wav.readUInt32LE(24), 44100);
    assert.equal(wav.readUInt16LE(34), 16);
    assert.equal(text(36, 4), 'data');
    assert.equal(wav.readUInt32LE(40), wav.length - 44);
    assert.equal(wav.readInt16LE(44), 0);
    assert.equal(wav.readInt16LE(wav.length - 2), 0);
    const frames = Math.round(duration * 44.1);
    const end = 44 + 2 * frames;
    assert.equal((wav.length - 44) / 2, 44100, '预加载的音轨须足够长，避免短采样在等待盖章时耗尽');
    assert.ok(wav.subarray(end).every(byte => byte === 0), '保护尾段必须完全静音');
    assert.equal(wav.readInt16LE(end - 2), 0);
    assert.ok(wav.subarray(end - 882, end).some(Boolean), '保留原始尾音');
    let max = 0, time = 0, energy = 0;
    for (let offset = 44; offset < end; offset += 2) {
      const amplitude = Math.abs(wav.readInt16LE(offset));
      energy += amplitude * amplitude;
      if (amplitude > max) {
        max = amplitude;
        time = (offset - 44) / 2 / 44.1;
      }
    }
    const rms = Math.sqrt(energy / frames) / 32768;
    assert.ok(rms >= minRms, `有效声音 RMS ${rms} 低于 ${minRms}`);
    assert.ok(max < 32767, '存在满幅或削波样本');
    assert.equal(max, Math.round(peak * 32767));
    assert.ok(time >= peakWindow[0] && time <= peakWindow[1], `峰值发生于 ${time} 毫秒`);
  });
}
