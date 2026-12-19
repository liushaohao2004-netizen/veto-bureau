import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { randomUUID } from 'expo-crypto';

const album = new Directory(Paths.document, 'products');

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
  await new File(uri).copy(copy);
  return copy;
}

// Only the app's private derivatives. Never delete the user's selected originals.
export function clearPrivatePhotos() {
  if (album.exists) album.delete();
}
