import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, FileMode, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import type { AttachmentSource } from '../session/uploads';

const OCTET_STREAM = 'application/octet-stream';

/** A local file read one range at a time, through a fresh handle per chunk. */
function fileSource(uri: string, name: string, mimeType: string | null | undefined, previewUri?: string): AttachmentSource {
  const file = new File(uri);
  return {
    name,
    mimeType: mimeType || file.type || OCTET_STREAM,
    size: file.size,
    previewUri,
    read: async (offset, length) => {
      const handle = file.open(FileMode.ReadOnly);
      try {
        handle.offset = offset;
        return await handle.readBytes(length);
      } finally {
        handle.close();
      }
    },
    base64: () => file.base64(),
  };
}

const lastSegment = (uri: string) => decodeURIComponent(uri.split('/').pop() || 'file');

/** Photos and videos from the library, as JPEG where iOS would hand over HEIC (the backend takes PNG, JPEG, GIF and WebP as images). */
export async function pickPhotos(limit: number): Promise<AttachmentSource[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: true,
    selectionLimit: limit,
    quality: 1,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) => fileSource(asset.uri, asset.fileName || lastSegment(asset.uri), asset.mimeType, asset.type === 'image' ? asset.uri : undefined));
}

/** Any files, copied to the cache so they can be read. */
export async function pickFiles(): Promise<AttachmentSource[]> {
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, base64: false });
  if (result.canceled) return [];
  return result.assets.map((asset) => fileSource(asset.uri, asset.name, asset.mimeType, asset.mimeType?.startsWith('image/') ? asset.uri : undefined));
}

/** Text held in memory (pasted or clipboard text), as UTF-8. */
export function textSource(name: string, text: string): AttachmentSource {
  const bytes = new TextEncoder().encode(text);
  return { name, mimeType: 'text/markdown', size: bytes.length, read: async (offset, length) => bytes.slice(offset, offset + length) };
}

export type ClipboardContent = { kind: 'image'; source: AttachmentSource } | { kind: 'text'; text: string } | { kind: 'empty' };

/** The clipboard's image (written to the cache as PNG) or else its text. */
export async function readClipboard(): Promise<ClipboardContent> {
  if (await Clipboard.hasImageAsync()) {
    const image = await Clipboard.getImageAsync({ format: 'png' });
    if (image) {
      const name = `pasted-${Date.now()}.png`;
      const file = new File(Paths.cache, name);
      await file.write(image.data.replace(/^data:[^,]*,/, ''), { encoding: 'base64' });
      return { kind: 'image', source: fileSource(file.uri, name, 'image/png', file.uri) };
    }
  }
  const text = await Clipboard.getStringAsync();
  return text ? { kind: 'text', text } : { kind: 'empty' };
}
