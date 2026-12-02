import type { PromptUploadChunkResult } from '@todex/protocol/promptUploads';
import { TERMINAL_IMAGE_MAX_BYTES } from '@todex/protocol/terminalText';
import { terminalImagePaste, uploadTerminalImages } from './terminalImages';
import type { AttachmentSource, UploadApi } from './uploads';

function image(name: string, mimeType: string, size = 10): AttachmentSource {
  return { name, mimeType, size, read: async (_offset, length) => new Uint8Array(length) };
}

function fakeApi() {
  const names: string[] = [];
  const api: UploadApi = {
    uploadPromptChunk: async (name, offset, bytes) => {
      names.push(name);
      const result: PromptUploadChunkResult = { uploadId: `u${names.length}`, path: `/up/u${names.length}/${name}`, name, mimeType: 'image/png', sizeBytes: offset + bytes.length };
      return result;
    },
  };
  return { api, names };
}

const when = new Date(2026, 9, 22, 15, 30, 45);

test('images upload under names the agents read, and their paths come back in order', async () => {
  const { api, names } = fakeApi();
  const paths = await uploadTerminalImages(api, [image('IMG 1.jpeg', 'image/jpeg'), image('pasted.png', 'image/png')], when);
  expect(names).toEqual(['paste-20261022-153045-1.jpg', 'paste-20261022-153045-2.png']);
  expect(paths).toEqual(['/up/u1/paste-20261022-153045-1.jpg', '/up/u2/paste-20261022-153045-2.png']);
  expect(terminalImagePaste(paths)).toBe('/up/u1/paste-20261022-153045-1.jpg /up/u2/paste-20261022-153045-2.png');
});

test('too large or unreadable images are refused before anything uploads', async () => {
  const { api, names } = fakeApi();
  await expect(uploadTerminalImages(api, [image('a.png', 'image/png'), image('b.png', 'image/png', TERMINAL_IMAGE_MAX_BYTES + 1)], when)).rejects.toThrow();
  await expect(uploadTerminalImages(api, [image('c.heic', 'image/heic')], when)).rejects.toThrow();
  expect(names).toEqual([]);
});
