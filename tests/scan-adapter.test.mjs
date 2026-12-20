import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { before } from 'node:test';
import { scanQrImage, scanSize } from '../src/domain/qrScan.ts';

test('微信压缩图首轮适度放大，小图不超两倍，整图仅缩小', () => {
  const corner = { x: 324, y: 432, width: 396, height: 528, maxEdge: 900 };
  const full = { x: 0, y: 0, width: 720, height: 960, maxEdge: 1080 };
  assert.deepEqual(scanSize(corner), { width: 675, height: 900 });
  assert.deepEqual(scanSize({ ...corner, width: 120, height: 160 }), { width: 240, height: 320 });
  assert.deepEqual(scanSize(full), { width: 720, height: 960 });
  assert.deepEqual(scanSize({ ...full, width: 1920, height: 1080 }), { width: 1080, height: 608 });
});

test('右下角预处理失败仍回退到整图，损坏图片不暴露解析器报错', async () => {
  const calls = [];
  await assert.rejects(scanQrImage(1080, 1920, async region => {
    calls.push(region);
    if (calls.length === 1) throw new Error('crop failed');
    return Uint8Array.of(1, 2, 3);
  }), { message: '未识别到审批码，请确认图片完整，或改用手动记录' });
  assert.deepEqual(calls, [
    { x: 486, y: 864, width: 594, height: 1056, maxEdge: 900 },
    { x: 0, y: 0, width: 1080, height: 1920, maxEdge: 1080 },
  ]);
});

// Only the Expo platform calls are replaced. The scanner still receives real byte arrays.
let pickApprovalImage;
before(async () => {
  const hook = registerHooks({
    resolve(name, context, next) {
      if (['expo-image-picker', 'expo-image-manipulator', 'expo-file-system'].includes(name)) {
        return { url: import.meta.url, shortCircuit: true };
      }
      return next(name, context);
    },
  });
  try {
    ({ pickApprovalImage } = await import('../src/scanPhoto.ts'));
  } finally {
    hook.deregister();
  }
});

let selection;
const calls = [];
export async function launchImageLibraryAsync() { return selection; }
export const Paths = { cache: { uri: 'file:///cache/' } };
export const SaveFormat = { JPEG: 'jpeg' };
export class File {
  exists = true;
  constructor(uri) { this.uri = uri; }
  delete() { calls.push(['delete', this.uri]); }
}
export const ImageManipulator = {
  manipulate(source) {
    calls.push(['load', typeof source === 'string' ? source : 'image']);
    return {
      crop(area) { calls.push(['crop', area]); },
      resize(size) { calls.push(['resize', size]); },
      release() { calls.push(['release context']); },
      async renderAsync() {
        return {
          width: 1080, height: 1920,
          release() { calls.push(['release image']); },
          async saveAsync(options) {
            calls.push(['save', options.format, options.base64]);
            return { uri: 'file:///cache/temp.jpg', base64: 'AQID' };
          },
        };
      },
    };
  },
};

test('取消选图不创建文件，横拍图使用解码后的实际方向，两次失败仍释放引用并仅删除临时 JPEG', async () => {
  selection = { canceled: true };
  assert.equal(await pickApprovalImage(), null);
  assert.deepEqual(calls, []);
  selection = { canceled: false, assets: [{ uri: 'file:///album/test.heic', width: 1920, height: 1080 }] };
  await assert.rejects(pickApprovalImage(), /未识别到审批码/);
  const filter = key => calls.filter(([action]) => action === key);
  assert.deepEqual(filter('crop'), [['crop', { originX: 486, originY: 864, width: 594, height: 1056 }]]);
  assert.deepEqual(filter('resize'), [
    ['resize', { width: 506, height: 900 }],
    ['resize', { width: 608, height: 1080 }],
  ]);
  assert.deepEqual(filter('save'), Array(2).fill(['save', 'jpeg', true]));
  assert.deepEqual(filter('delete'), Array(2).fill(['delete', 'file:///cache/temp.jpg']));
  assert.equal(filter('release image').length, 3);
  assert.equal(filter('release context').length, 3);
});

test('识图结束后仅清理自己的选图缓存，保留相册来源和不相关路径', async () => {
  const file = '5348a196-f8d8-47d6-a5fd-635e96403245.png';
  const cache = 'file:///cache/ImagePicker/' + file;
  calls.length = 0;
  for (const uri of [cache, 'file:///album/ImagePicker/' + file, 'content://photos/' + file]) {
    selection = { canceled: false, assets: [{ uri }] };
    await assert.rejects(pickApprovalImage(), /未识别到审批码/);
  }
  assert.deepEqual(calls.filter(([action, uri]) => action === 'delete' && uri !== 'file:///cache/temp.jpg'),
    [['delete', cache]]);
});
