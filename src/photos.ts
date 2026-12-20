import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { randomUUID } from 'expo-crypto';
import { Image } from 'react-native';
import { storage } from './cloud/preview';

const album = new Directory(Paths.document, storage.photos);

export function photoUri(name: string | null) {
  return name ? new File(album, name).uri : null;
}

export async function choosePhoto() {
  const selection = await launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: false,
    exif: false,
  });
  if (selection.canceled) return null;
  const asset = selection.assets[0];
  if (!asset) throw new Error('请重新选择图片。');
  const context = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 1440) {
    context.resize(asset.width >= asset.height ? { width: 1440 } : { height: 1440 });
  }
  const image = await context.renderAsync();
  try {
    return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.84 })).uri;
  } finally {
    image.release();
    context.release();
  }
}

export async function keepPhoto(uri: string) {
  album.create({ idempotent: true });
  const copy = new File(album, randomUUID() + '.jpg');
  try {
    await new File(uri).copy(copy);
  } catch (error) {
    removePrivatePhoto(copy.name);
    throw error;
  }
  return copy;
}

// Only a private filename from the ledger or keepPhoto, never a picker URI.
export function removePrivatePhoto(name: string) {
  if (!/^[\w-]{1,128}\.(jpe?g|webp|png|heic|heif|avif|gif)$/i.test(name)) return;
  try {
    const file = new File(album, name);
    if (file.exists) file.delete();
  } catch {
    // A cleanup failure must not turn a committed edit into a failed save.
  }
}

// Only called after the sender opts in. Keep the larger local copy for the ledger.
export async function approvalPhoto(uri: string) {
  const { width, height } = await Image.getSize(uri);
  for (const side of [960, 640, 420]) {
    const context = ImageManipulator.manipulate(uri);
    try {
      if (Math.max(width, height) > side) {
        context.resize(width >= height ? { width: side } : { height: side });
      }
      const image = await context.renderAsync();
      try {
        const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.72, base64: true });
        const temp = new File(saved.uri);
        if (temp.exists) temp.delete();
        // 180 KiB divides evenly into three-byte base64 groups.
        if (saved.base64 && saved.base64.length <= (180 * 1024 / 3) * 4) {
          return 'data:image/jpeg;base64,' + saved.base64;
        }
      } finally {
        image.release();
      }
    } finally {
      context.release();
    }
  }
  throw new Error('配图过大，请换图');
}

// Only the app's private derivatives. Never delete the user's selected originals.
export function clearPrivatePhotos() {
  if (album.exists) album.delete();
}
