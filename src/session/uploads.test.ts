import { PROMPT_UPLOAD_CHUNK_BYTES, type PromptUploadChunkResult } from '@todex/protocol/promptUploads';
import { ComposerAttachments, MAX_COMPOSER_ATTACHMENTS, insertion, uniqueAttachmentName, uploadPromptFile, type AttachmentSource, type UploadApi } from './uploads';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function source(name: string, size: number, mimeType = 'application/octet-stream', extra: Partial<AttachmentSource> = {}): AttachmentSource {
  return { name, size, mimeType, read: async (offset, length) => new Uint8Array(length).fill(offset % 251), ...extra };
}

function fakeApi(fail?: (offset: number) => unknown) {
  const calls: { name: string; offset: number; length: number; uploadId?: string; conversationId?: string }[] = [];
  const api: UploadApi = {
    uploadPromptChunk: async (name, offset, bytes, uploadId, _timeoutMs, conversationId) => {
      calls.push({ name, offset, length: bytes.length, uploadId, ...(conversationId ? { conversationId } : {}) });
      const error = fail?.(offset);
      if (error) throw error;
      const result: PromptUploadChunkResult = { uploadId: 'u1', path: `/tmp/todex/file/u1/${name}`, name, mimeType: name.endsWith('.png') ? 'image/png' : 'text/plain', sizeBytes: offset + bytes.length };
      return result;
    },
  };
  return { api, calls };
}

test('a file goes up in chunks that carry the upload id after the first', async () => {
  const { api, calls } = fakeApi();
  const size = PROMPT_UPLOAD_CHUNK_BYTES * 2 + 5;
  const result = await uploadPromptFile(api, source('big.bin', size));
  expect(calls.map(({ offset, length, uploadId }) => [offset, length, uploadId])).toEqual([
    [0, PROMPT_UPLOAD_CHUNK_BYTES, undefined],
    [PROMPT_UPLOAD_CHUNK_BYTES, PROMPT_UPLOAD_CHUNK_BYTES, 'u1'],
    [PROMPT_UPLOAD_CHUNK_BYTES * 2, 5, 'u1'],
  ]);
  expect(result.sizeBytes).toBe(size);
});

test('an empty file still sends one chunk', async () => {
  const { api, calls } = fakeApi();
  await uploadPromptFile(api, source('empty.txt', 0));
  expect(calls).toEqual([{ name: 'empty.txt', offset: 0, length: 0, uploadId: undefined }]);
});

test('names stay distinct', () => {
  expect(uniqueAttachmentName('a.png', ['a.png', 'a.png 2'])).toBe('a.png 3');
  expect(uniqueAttachmentName('b.png', ['a.png'])).toBe('b.png');
});

test('attachments upload when added and become prompt content', async () => {
  const { api } = fakeApi();
  const attachments = new ComposerAttachments(() => api);
  expect(attachments.add(source('shot.png', 10, 'image/png'))).toBeNull();
  expect(attachments.add(source('notes.txt', 4, 'text/plain'))).toBeNull();
  expect(attachments.blocker()).not.toBeNull();
  await flush();
  expect(attachments.blocker()).toBeNull();
  expect(attachments.items.get().map((item) => [item.kind, item.state])).toEqual([['image', 'uploaded'], ['file', 'uploaded']]);
  expect(attachments.content()).toEqual([
    { type: 'localImage', path: '/tmp/todex/file/u1/shot.png' },
    { type: 'file', path: '/tmp/todex/file/u1/notes.txt', name: 'notes.txt' },
  ]);
});

test('limits refuse the ninth attachment and files over 100 MB', () => {
  const attachments = new ComposerAttachments(() => fakeApi().api);
  for (let index = 0; index < MAX_COMPOSER_ATTACHMENTS; index += 1) expect(attachments.add(source(`f${index}`, 1))).toBeNull();
  expect(attachments.add(source('one-more', 1))).not.toBeNull();
  expect(new ComposerAttachments(() => null).add(source('huge', 100 * 1024 * 1024 + 1))).not.toBeNull();
});

test('a failed upload blocks sending until it is retried or removed', async () => {
  let failing = true;
  const { api } = fakeApi(() => (failing ? new Error('network down') : null));
  const attachments = new ComposerAttachments(() => api);
  attachments.add(source('a.txt', 3));
  await flush();
  const [item] = attachments.items.get();
  expect(item.state).toBe('failed');
  expect(item.error).toBe('network down');
  expect(attachments.blocker()).not.toBeNull();
  failing = false;
  attachments.retry(item.id);
  await flush();
  expect(attachments.items.get()[0].state).toBe('uploaded');
  attachments.remove(item.id);
  expect(attachments.content()).toEqual([]);
});

test('a backend without uploads takes images inline and refuses other files', async () => {
  const unsupported = Object.assign(new Error('not found'), { httpStatus: 404 });
  const { api } = fakeApi(() => unsupported);
  const attachments = new ComposerAttachments(() => api);
  attachments.add(source('a.png', 3, 'image/png', { base64: async () => 'AAAA' }));
  attachments.add(source('b.pdf', 3, 'application/pdf'));
  await flush();
  expect(attachments.items.get().map((item) => item.state)).toEqual(['uploaded', 'failed']);
  attachments.remove(attachments.items.get()[1].id);
  expect(attachments.content()).toEqual([{ type: 'image', data: 'AAAA', mimeType: 'image/png' }]);
});

test('the inserted text is found between the unchanged ends', () => {
  expect(insertion('hello world', 'hello big world')).toEqual({ before: 'hello ', inserted: 'big ', after: 'world' });
  expect(insertion('', 'pasted')).toEqual({ before: '', inserted: 'pasted', after: '' });
  expect(insertion('aa', 'aaa')).toEqual({ before: 'aa', inserted: 'a', after: '' });
  expect(insertion('abc', 'ab')).toBeNull();
});

test('a private conversation\'s attachments go to its private folder', async () => {
  const { api, calls } = fakeApi();
  const attachments = new ComposerAttachments(() => api, () => 'private-1');
  attachments.add(source('secret.txt', 4, 'text/plain'));
  await flush();
  expect(calls).toEqual([{ name: 'secret.txt', offset: 0, length: 4, uploadId: undefined, conversationId: 'private-1' }]);
});

test('a quote is a reference sent inline, with nothing uploaded', async () => {
  const { api, calls } = fakeApi();
  const attachments = new ComposerAttachments(() => api);
  expect(attachments.addReference('Conversation excerpt', 'quoted words', 'e7')).toBeNull();
  expect(attachments.addReference('Conversation excerpt', 'more')).toBeNull();
  await flush();
  expect(calls).toEqual([]);
  expect(attachments.blocker()).toBeNull();
  expect(attachments.items.get().map((item) => [item.kind, item.name, item.messageId])).toEqual([
    ['reference', 'Conversation excerpt', 'e7'],
    ['reference', 'Conversation excerpt 2', undefined],
  ]);
  expect(attachments.content()).toEqual([
    { type: 'text', text: '[引用: Conversation excerpt]\nContent:\nquoted words' },
    { type: 'text', text: '[引用: Conversation excerpt 2]\nContent:\nmore' },
  ]);
  const [first] = attachments.items.get();
  if (!first) throw new Error('missing');
  attachments.saveText(first.id, 'edited');
  expect(attachments.items.get()[0]?.textContent).toBe('edited');
  expect(await attachments.readText(first.id)).toBe('edited');
});

test('a text file previews its text and an edit uploads it again', async () => {
  const { api, calls } = fakeApi();
  const attachments = new ComposerAttachments(() => api);
  const bytes = new TextEncoder().encode('hello');
  attachments.add({ name: 'notes.md', mimeType: 'application/octet-stream', size: bytes.length, read: async (offset, length) => bytes.slice(offset, offset + length) });
  attachments.add(source('blob.bin', 4));
  attachments.add(source('shot.png', 4, 'image/png'));
  await flush();
  const [text, binary, image] = attachments.items.get();
  if (!text || !binary || !image) throw new Error('missing');
  expect(await attachments.readText(text.id)).toBe('hello');
  expect(await attachments.readText(binary.id)).toBeNull();
  expect(await attachments.readText(image.id)).toBeNull();
  attachments.saveText(text.id, 'hello again');
  expect(attachments.items.get()[0]?.state).toBe('uploading');
  await flush();
  expect(attachments.items.get()[0]?.state).toBe('uploaded');
  expect(calls.at(-1)).toMatchObject({ name: 'notes.md', length: 11 });
  expect(await attachments.readText(text.id)).toBe('hello again');
});
