import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import { parsePrivateConversationStorage, PrivateStorageReader } from './privateStorage';

const response = (status: number, json: unknown): SecureResponse => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(json)) });

describe('parsePrivateConversationStorage', () => {
  it('accepts memory and disk only', () => {
    expect(parsePrivateConversationStorage({ privateConversationStorage: 'disk' })).toBe('disk');
    expect(parsePrivateConversationStorage({ privateConversationStorage: 'memory' })).toBe('memory');
    expect(parsePrivateConversationStorage({ privateConversationStorage: 'tape' })).toBeUndefined();
    expect(parsePrivateConversationStorage({})).toBeUndefined();
    expect(parsePrivateConversationStorage(null)).toBeUndefined();
  });
});

describe('PrivateStorageReader', () => {
  it('reads /v2/version once per link epoch', async () => {
    const requests: SecureRequest[] = [];
    let answer: () => Promise<SecureResponse> = async () => response(200, { privateConversationStorage: 'disk' });
    const reader = new PrivateStorageReader(() => ({ fetch: (request) => {
      requests.push(request);
      return answer();
    } }));
    await expect(reader.read('b1', 1)).resolves.toBe('disk');
    await expect(reader.read('b1', 1)).resolves.toBe('disk');
    expect(requests).toEqual([{ method: 'GET', path: '/v2/version', headers: { accept: 'application/json' } }]);
    answer = async () => response(200, { privateConversationStorage: 'memory' });
    await expect(reader.read('b1', 2)).resolves.toBe('memory');
    expect(requests).toHaveLength(2);
  });

  it('reads again after a failed read', async () => {
    let calls = 0;
    const reader = new PrivateStorageReader(() => ({ fetch: async () => {
      calls += 1;
      if (calls === 1) throw new Error('offline');
      return response(200, { privateConversationStorage: 'disk' });
    } }));
    await expect(reader.read('b1', 1)).resolves.toBeUndefined();
    await expect(reader.read('b1', 1)).resolves.toBe('disk');
  });
});
