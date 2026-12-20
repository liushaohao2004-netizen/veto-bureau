import { toByteArray } from 'base64-js';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import type { Message } from './domain/protocol.ts';
import type { ScanRegion } from './domain/qrScan.ts';

function discardTemp(uri: string) {
  try {
    const temp = new File(uri);
    if (temp.exists) temp.delete();
  } catch {
    // Cache eviction must not invalidate a successfully decoded receipt.
  }
}

async function jpegRegion(source: ImageRef, originalUri: string, region: ScanRegion,
  size: { width: number; height: number }) {
  const { x, y, width, height } = region;
  const context = ImageManipulator.manipulate(source);
  try {
    if (x || y) context.crop({ originX: x, originY: y, width, height });
    if (width !== size.width || height !== size.height) context.resize(size);
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.96, base64: true });
      if (saved.uri !== originalUri && saved.uri.startsWith('file:')) discardTemp(saved.uri);
      if (!saved.base64) throw new Error('图片读取失败');
      return toByteArray(saved.base64);
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

export async function pickApprovalImage(): Promise<Message | null> {
  const selection = await launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: false,
    exif: false,
  });
  if (selection.canceled) return null;
  const { scanQrImage, scanSize, scanFailure } = await import('./domain/qrScan.ts');
  const asset = selection.assets[0];
  if (!asset) throw new Error(scanFailure);
  // Decode once, bounded even for long screenshots. EXIF orientation can swap the picker dimensions.
  let context;
  try {
    context = ImageManipulator.manipulate(asset.uri, { maxWidth: 2048, maxHeight: 2048 });
    const source = await context.renderAsync();
    try {
      return await scanQrImage(source.width, source.height,
        region => jpegRegion(source, asset.uri, region, scanSize(region)));
    } finally {
      source.release();
    }
  } catch {
    throw new Error(scanFailure);
  } finally {
    context?.release();
    // Expo may return a private ImagePicker copy. Never touch a photo-library or external file URI.
    const pickerCache = Paths.cache.uri.replace(/\/+$/, '') + '/ImagePicker/';
    if (asset.uri.startsWith(pickerCache) && /^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(asset.uri.slice(pickerCache.length))) {
      discardTemp(asset.uri);
    }
  }
}
