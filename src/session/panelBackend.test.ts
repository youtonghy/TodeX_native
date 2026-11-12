import type { BackendProfile } from './backends';
import { resolvePanelBackend } from './panelBackend';

const profile = (id: string, patch: Partial<BackendProfile> = {}): BackendProfile => ({
  id, name: id, serverUrl: `http://${id}`, authToken: '', tenantId: 'local', deviceSecret: 'seed', encryptionProtocol: 'ml-kem-768',
  encryptionPublicKey: 'pub', transportVerified: true, createdAt: 0, updatedAt: 0, ...patch,
});

test('the picked backend while usable, else the first paired and enabled one', () => {
  const profiles = [profile('unpaired', { deviceSecret: '' }), profile('off', { disabled: true }), profile('a'), profile('b')];
  expect(resolvePanelBackend(profiles, 'b')?.id).toBe('b');
  expect(resolvePanelBackend(profiles, null)?.id).toBe('a');
  expect(resolvePanelBackend(profiles, 'off')?.id).toBe('a');
  expect(resolvePanelBackend(profiles, 'gone')?.id).toBe('a');
  expect(resolvePanelBackend([profile('x', { transportVerified: false })], null)).toBeUndefined();
});
