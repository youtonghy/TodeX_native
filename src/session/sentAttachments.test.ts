import type { ConversationEvent } from '@todex/protocol/v2';
import type { KeyValueStore } from '../platform/storage';
import {
  SentAttachmentReceipts,
  attachmentsFromRequestContent,
  bindSentAttachmentEvents,
  pruneSentAttachmentRecords,
  restoreSentAttachmentRecords,
  storedSentAttachmentRecords,
  type SentAttachmentRecord,
} from './sentAttachments';

const message = (eventId: string, sequence: number, payload: Record<string, unknown>): ConversationEvent => ({
  schemaVersion: 2, eventId, conversationId: 'c1', sequence, time: '2026-10-01T00:00:00Z', type: 'message.created', payload: { role: 'user', ...payload },
});

function memoryKv() {
  const data = new Map<string, unknown>();
  const kv: KeyValueStore = {
    getJson: async (key) => data.get(key) ?? null,
    setJson: async (key, value) => { data.set(key, JSON.parse(JSON.stringify(value))); },
    remove: async (key) => { data.delete(key); },
  };
  return { kv, data };
}

describe('attachmentsFromRequestContent (the desktop rules)', () => {
  it('lists inline images, uploaded images and files, and quoted or attached text', () => {
    const list = attachmentsFromRequestContent('e1', [
      { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/PNG' },
      { type: 'localImage', path: '/uploads/u1/shot.jpg' },
      { type: 'file', path: '/uploads/u2/notes.md', name: 'notes.md' },
      { type: 'text', text: '[引用: Conversation excerpt]\nContent:\nquoted words' },
      { type: 'text', text: '[附件: a.txt]\nplain body' },
      { type: 'text', text: 'not an attachment' },
      { type: 'image', data: 'x', mimeType: 'text/html' },
    ]);
    expect(list).toEqual([
      { id: 'e1:attachment:0', kind: 'image', name: 'Image 1', mimeType: 'image/png', sizeBytes: null, previewUrl: 'data:image/PNG;base64,iVBORw0KGgo=' },
      { id: 'e1:attachment:1', kind: 'image', name: 'shot.jpg', mimeType: 'image/*', sizeBytes: null, path: '/uploads/u1/shot.jpg' },
      { id: 'e1:attachment:2', kind: 'file', name: 'notes.md', mimeType: 'application/octet-stream', sizeBytes: null, path: '/uploads/u2/notes.md' },
      { id: 'e1:attachment:3', kind: 'file', name: 'Conversation excerpt', mimeType: 'text/plain', sizeBytes: null, textContent: 'quoted words' },
      { id: 'e1:attachment:4', kind: 'file', name: 'a.txt', mimeType: 'text/plain', sizeBytes: null, textContent: 'plain body' },
    ]);
  });
});

describe('records', () => {
  const record = (requestId: string, extra: Partial<SentAttachmentRecord> = {}): SentAttachmentRecord => ({
    conversationId: 'b:c1', requestId, text: 'hi', attachments: [{ id: 'a', kind: 'file', name: 'x', mimeType: 'text/plain', sizeBytes: 3, textContent: 'abc' }], ...extra,
  });

  it('bind to their message by request id, or by the turn a prompt started', () => {
    const records = [record('q1'), record('turn:t2', { turnId: 't2' })];
    const bound = bindSentAttachmentEvents(records, 'b:c1', [
      message('e1', 1, { clientRequestId: 'q1', turnId: 't1' }),
      message('e2', 2, { clientRequestId: 'cmd-9', turnId: 't2' }),
    ]);
    expect(bound.map(({ eventId, turnId }) => [eventId, turnId])).toEqual([['e1', 't1'], ['e2', 't2']]);
    expect(bindSentAttachmentEvents(bound, 'b:c1', [message('e1', 1, { clientRequestId: 'q1', turnId: 't1' })])).toBe(bound);
  });

  it('store ids only and come back content-less', () => {
    const stored = storedSentAttachmentRecords([record('q1', { eventId: 'e1', turnId: 't1' })]);
    expect(stored).toEqual([{ conversationId: 'b:c1', requestId: 'q1', eventId: 'e1', turnId: 't1' }]);
    expect(restoreSentAttachmentRecords(stored)).toEqual({ records: [{ ...stored[0], text: '', attachments: [], restored: true }], hadContent: false });
    expect(restoreSentAttachmentRecords([{ ...stored[0], text: 'leak' }]).hadContent).toBe(true);
    expect(restoreSentAttachmentRecords('junk')).toEqual({ records: [], hadContent: false });
  });

  it('keep the newest 150', () => {
    const many = Array.from({ length: 160 }, (_, index) => record(`r${index}`));
    const kept = pruneSentAttachmentRecords(many);
    expect(kept).toHaveLength(150);
    expect(kept[0]?.requestId).toBe('r10');
  });
});

describe('SentAttachmentReceipts', () => {
  const content = [{ type: 'localImage', path: '/uploads/u1/shot.png' }, { type: 'file', path: '/uploads/u2/a.md', name: 'a.md' }];

  it('shows a sent prompt\'s attachments under its message, with this device\'s thumbnails', () => {
    const receipts = new SentAttachmentReceipts(null);
    receipts.rememberPreview('/uploads/u1/shot.png', 'file:///cache/shot.png');
    receipts.sent('b:c1', { requestId: 'turn:t1', turnId: 't1' }, 'look', content);
    receipts.ingest('b:c1', [message('e1', 4, { clientRequestId: 'cmd', turnId: 't1' })]);
    const list = receipts.attachmentsFor('b:c1', 'e1');
    expect(list.map((item) => [item.name, item.previewUrl])).toEqual([['shot.png', 'file:///cache/shot.png'], ['a.md', undefined]]);
    // The same array while nothing changed, so rows reading it stay put.
    expect(receipts.attachmentsFor('b:c1', 'e1')).toBe(list);
    expect(receipts.attachmentsFor('b:c1', 'e9')).toHaveLength(0);
  });

  it('rebuilds a full-detail message from its retry request, once', () => {
    const receipts = new SentAttachmentReceipts(null);
    const full = message('e2', 5, { clientRequestId: 'x', turnId: 't2', retryRequest: { text: 'see', content } });
    receipts.ingest('b:c1', [full]);
    expect(receipts.attachmentsFor('b:c1', 'e2').map((item) => item.name)).toEqual(['shot.png', 'a.md']);
    // A prompt the device sent and the message read in full stay one receipt.
    receipts.sent('b:c1', { requestId: 'turn:t2', turnId: 't2' }, 'see', content);
    expect(receipts.records.get()).toHaveLength(1);
    // Messages without attachments keep nothing.
    receipts.ingest('b:c1', [message('e3', 6, { retryRequest: { text: 'plain', content: [] } })]);
    expect(receipts.records.get()).toHaveLength(1);
  });

  it('stores ids only, never for private conversations, and reads restored ones back when shown', async () => {
    const { kv, data } = memoryKv();
    const first = new SentAttachmentReceipts(kv);
    await first.hydrate();
    first.sent('b:c1', { requestId: 'turn:t1', turnId: 't1' }, 'look', content);
    first.ingest('b:c1', [message('e1', 4, { turnId: 't1' })]);
    first.sent('b:p1', { requestId: 'turn:t5', turnId: 't5' }, 'secret', content, true);
    await Promise.resolve();
    expect(data.get('chat.sentAttachments.v1')).toEqual([{ conversationId: 'b:c1', requestId: 'turn:t1', eventId: 'e1', turnId: 't1' }]);

    const next = new SentAttachmentReceipts(kv);
    await next.hydrate();
    expect(next.attachmentsFor('b:c1', 'e1')).toHaveLength(0);
    const timeline = [{ id: 'e1', kind: 'outgoing', sequence: 4 }, { id: 'e7', kind: 'incoming', sequence: 5 }];
    expect(next.takeRefills('b:c1', [{ id: 'e1', kind: 'outgoing', sequence: 4, detailLocked: true }])).toEqual([]);
    expect(next.takeRefills('b:c1', timeline)).toEqual([{ eventId: 'e1', sequence: 4 }]);
    expect(next.takeRefills('b:c1', timeline)).toEqual([]);
    next.ingest('b:c1', [message('e1', 4, { turnId: 't1', retryRequest: { text: 'look', content } })]);
    expect(next.attachmentsFor('b:c1', 'e1').map((item) => item.name)).toEqual(['shot.png', 'a.md']);
  });
});
