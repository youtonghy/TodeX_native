import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, FileMode, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'react-native';
import type { AttachmentSource } from '../session/uploads';

const OCTET_STREAM = 'application/octet-stream';

/**
 * Photos go up as JPEG with the long edge at most this many pixels: the
 * backend hands an image to the agent base64-encoded in one protocol line
 * capped at 4 MiB (`MAX_PROTOCOL_LINE_BYTES`), which a full-size phone photo
 * exceeds, and models scale images to about this size anyway.
 */
const MAX_IMAGE_EDGE = 2048;
/** Images already this small (and within the edge) are sent as they are. */
const SMALL_IMAGE_BYTES = 1024 * 1024;

const jpegName = (name: string) => `${name.replace(/\.[^.]+$/, '')}.jpg`;

/** Re-encodes an image as JPEG, scaled so its long edge fits `MAX_IMAGE_EDGE`; returns the new file's URI. */
async function compactImage(uri: string): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  const original = await context.renderAsync();
  const scale = MAX_IMAGE_EDGE / Math.max(original.width, original.height);
  let image = original;
  if (scale < 1) {
    const resizing = ImageManipulator.manipulate(original).resize({ width: Math.round(original.width * scale) });
    image = await resizing.renderAsync();
    resizing.release();
  }
  try {
    const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
    return result.uri;
  } finally {
    context.release();
    original.release();
    if (image !== original) image.release();
  }
}

/** A picked or pasted image as an attachment, compacted when it is large (GIFs keep their animation). */
async function imageSource(uri: string, name: string, mimeType: string | null | undefined, size: number | undefined, width?: number, height?: number): Promise<AttachmentSource> {
  if (mimeType === 'image/gif') return fileSource(uri, name, mimeType, uri);
  let large = (size ?? Number.POSITIVE_INFINITY) > SMALL_IMAGE_BYTES;
  // A small file can still be a large image (a screenshot): measure it when the caller could not.
  if (!large) {
    const edge = width !== undefined && height !== undefined
      ? Math.max(width, height)
      : await Image.getSize(uri).then((measured) => Math.max(measured.width, measured.height), () => 0);
    large = edge > MAX_IMAGE_EDGE;
  }
  if (!large) return fileSource(uri, name, mimeType, uri);
  const compacted = await compactImage(uri);
  return fileSource(compacted, jpegName(name), 'image/jpeg', compacted);
}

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
  return Promise.all(result.assets.map((asset) => {
    const name = asset.fileName || lastSegment(asset.uri);
    return asset.type === 'image'
      ? imageSource(asset.uri, name, asset.mimeType, asset.fileSize, asset.width, asset.height)
      : fileSource(asset.uri, name, asset.mimeType);
  }));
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

/** iOS 16+ pastes through the system Paste control, which needs no permission prompt (a programmatic read can come back empty). */
export const systemPasteAvailable = Clipboard.isPasteButtonAvailable;

/** A pasted image (a data URL) written to the cache as PNG. */
async function pastedImage(dataUrl: string): Promise<ClipboardContent> {
  const name = `pasted-${Date.now()}.png`;
  const file = new File(Paths.cache, name);
  await file.write(dataUrl.replace(/^data:[^,]*,/, ''), { encoding: 'base64' });
  return { kind: 'image', source: await imageSource(file.uri, name, 'image/png', file.size) };
}

/** What the system Paste control handed over. */
export function pastedContent(payload: Clipboard.PasteEventPayload): Promise<ClipboardContent> {
  if (payload.type === 'image') return pastedImage(payload.data);
  return Promise.resolve(payload.text ? { kind: 'text', text: payload.text } : { kind: 'empty' });
}

/** Images pasted into the composer's text input (`expo-paste-input` writes them to temporary files). */
export function pastedImageFiles(uris: readonly string[]): Promise<AttachmentSource[]> {
  return Promise.all(uris.map((uri) => {
    const file = new File(uri);
    return imageSource(file.uri, lastSegment(uri), file.type || 'image/png', file.size);
  }));
}

/** The clipboard's image (written to the cache as PNG) or else its text. */
export async function readClipboard(): Promise<ClipboardContent> {
  if (await Clipboard.hasImageAsync()) {
    const image = await Clipboard.getImageAsync({ format: 'png' });
    if (image) return pastedImage(image.data);
  }
  const text = await Clipboard.getStringAsync();
  return text ? { kind: 'text', text } : { kind: 'empty' };
}
