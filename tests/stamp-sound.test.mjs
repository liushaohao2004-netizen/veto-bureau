import { strict as assert } from 'node:assert';
import test from 'node:test';
import { bindStampSound } from '../src/components/motion/stampSound.ts';

function nativePlayer(position = 0) {
  let listener;
  let seek;
  const calls = [];
  const player = {
    currentTime: position,
    isLoaded: true,
    addListener(event, fn) {
      assert.equal(event, 'playbackStatusUpdate');
      listener = fn;
      return { remove() { listener = null; calls.push('remove'); } };
    },
    pause() { calls.push('pause'); },
    seekTo(seconds) {
      calls.push(['seek', seconds]);
      seek = Promise.withResolvers();
      return seek.promise;
    },
    play() { calls.push(['play', this.currentTime]); },
  };
  return {
    calls, player,
    status(patch) { Object.assign(player, patch); listener?.(patch); },
    async settle(ok = true, reportedTime = 0) {
      assert.ok(seek);
      if (ok) {
        player.currentTime = reportedTime;
        seek.resolve();
      } else seek.reject(new Error('音频焦点被系统收回'));
      await Promise.resolve();
    },
  };
}

function fixture(position = 0) {
  const f = nativePlayer(position);
  const sound = bindStampSound(f.player);
  if (position) {
    sound.play();
    f.calls.length = 0;
  }
  return { ...f, sound };
}

test('起点已就绪时原调用栈内播放，不等待 Promise 或重复触发', () => {
  const f = fixture();
  f.sound.prepare();
  f.sound.play();
  assert.deepEqual(f.calls, [['play', 0]]);
  f.status({ isLoaded: true });
  assert.equal(f.calls.length, 1);
});

test('播放结束时即使已离开就绪态，也先暂停再归零，避免自动重播', async () => {
  const f = fixture();
  f.status({ didJustFinish: true, isLoaded: false, currentTime: 0.235 });
  assert.deepEqual(f.calls, ['pause', ['seek', 0]]);
  await f.settle();
  f.status({ isLoaded: true });
  assert.equal(f.calls.length, 2);
  f.sound.play();
  assert.deepEqual(f.calls.at(-1), ['play', 0]);
});

test('按下时预归零，撞击复用尚未完成的 seek，先就绪或先归零都只播放一次', async () => {
  for (const readyFirst of [true, false]) {
    const f = fixture(0.1);
    f.sound.prepare();
    assert.deepEqual(f.calls, ['pause', ['seek', 0]]);
    f.player.isLoaded = false;
    f.sound.play();
    if (readyFirst) f.status({ isLoaded: true, currentTime: 0 });
    assert.equal(f.calls.length, 2);
    await f.settle();
    if (!readyFirst) {
      assert.equal(f.calls.length, 2);
      f.status({ isLoaded: true });
    }
    assert.deepEqual(f.calls, ['pause', ['seek', 0], ['play', 0]]);
  }
});

test('归零失败丢弃本次音效，重试从零播放', async () => {
  const f = fixture(0.18);
  f.sound.play();
  await f.settle(false);
  assert.deepEqual(f.calls, ['pause', ['seek', 0]]);
  f.sound.prepare();
  await f.settle();
  f.sound.play();
  assert.deepEqual(f.calls, ['pause', ['seek', 0], 'pause', ['seek', 0], ['play', 0]]);
});

test('取消或卸载后即使异步准备成功也不会补播，卸载同时移除监听', async () => {
  for (const action of ['cancel', 'dispose']) {
    const f = fixture(0.03);
    f.sound.play();
    f.sound[action]();
    await f.settle();
    f.status({ isLoaded: true });
    assert.equal(f.calls.at(-1), action === 'cancel' ? 'pause' : 'remove');
    assert.equal(f.calls.some(call => call[0] === 'play'), false);
  }
});

test('Android 已归零但 currentTime 仍报 0.235 时，下一击同步起音且不重复 seek', async () => {
  const f = fixture();
  f.sound.play();
  f.status({ didJustFinish: true, currentTime: 0.235 });
  await f.settle(true, 0.235);
  f.sound.prepare();
  f.sound.play();
  assert.deepEqual(f.calls, [['play', 0], 'pause', ['seek', 0], ['play', 0.235]]);
  f.status({ isLoaded: true, currentTime: 0 });
  assert.equal(f.calls.length, 4);
});

test('木章连续 20 次轮流落章，上一槽仍在归零时不等待、不重放', async () => {
  const slots = [nativePlayer(), nativePlayer()];
  const sound = bindStampSound(slots[0].player, slots[1].player);
  for (let i = 0; i < 20; i++) {
    const next = slots[i % 2];
    sound.prepare();
    sound.play();
    assert.equal(next.calls.at(-1)?.[0], 'play');
    if (i) await slots[1 - i % 2].settle(true, 0.235);
    next.status({ didJustFinish: true, currentTime: 0.235 });
  }
  await slots[1].settle(true, 0.235);
  for (const f of slots) {
    assert.equal(f.calls.filter(c => c[0] === 'play').length, 10);
    assert.equal(f.calls.filter(c => c[0] === 'seek').length, 10);
  }
  sound.dispose();
  for (const f of slots) assert.equal(f.calls.at(-1), 'remove');
});

test('轮到的槽仍在首载时改用另一槽，迟来的就绪事件不会补播', () => {
  const a = nativePlayer(), b = nativePlayer();
  a.player.isLoaded = false;
  const sound = bindStampSound(a.player, b.player);
  sound.play();
  assert.deepEqual(b.calls, [['play', 0]]);
  a.status({ isLoaded: true });
  assert.deepEqual(a.calls, []);
});

test('原生 play 立即回调就绪也不会让两槽重复响，首槽抛错改用备用槽', () => {
  for (const failed of [false, true]) {
    const a = nativePlayer(), b = nativePlayer();
    const sound = bindStampSound(a.player, b.player);
    a.player.play = () => {
      if (failed) throw new Error('首槽暂不可用');
      a.calls.push('played');
      a.status({ isLoaded: true });
    };
    sound.play();
    assert.deepEqual(a.calls, failed ? [] : ['played']);
    assert.deepEqual(b.calls, failed ? [['play', 0]] : []);
    sound.dispose();
  }
});

test('两槽在首次订阅期间加载完成，即使没有收到首帧事件也能同步落章', () => {
  const slots = [nativePlayer(), nativePlayer()];
  for (const { player } of slots) {
    player.isLoaded = false;
    const subscribe = player.addListener;
    player.addListener = (...args) => {
      player.isLoaded = true;
      return subscribe(...args);
    };
  }
  const sound = bindStampSound(slots[0].player, slots[1].player);
  sound.prepare();
  sound.play();
  assert.deepEqual(slots.flatMap(f => f.calls), [['play', 0]]);
  sound.dispose();
});

test('首载未就绪时允许 200 毫秒内补播，超出节拍则丢弃', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const delay of [15, 85, 200, 201]) {
    const f = fixture();
    f.player.isLoaded = false;
    f.sound.play();
    assert.equal(f.calls.length, 0);
    now += delay;
    f.status({ isLoaded: true });
    assert.deepEqual(f.calls, delay <= 200 ? [['play', 0]] : []);
  }
});
