import type { SshLoginAnswer, SshLoginAnswerInput } from '@todex/protocol/ssh';
import type { SecretStore } from '../platform/storage';
import { SshLogins, sshPasswordKey } from './sshLogin';

function setup(answers: SshLoginAnswer[], saved: Record<string, string> = {}) {
  const calls: { host: string; input: SshLoginAnswerInput }[] = [];
  const secrets: SecretStore = {
    get: async (key) => saved[key] ?? null,
    set: async (key, value) => { saved[key] = value; },
    remove: async (key) => { delete saved[key]; },
  };
  const logins = new SshLogins({
    answer: async (_backendId, host, input) => { calls.push({ host, input }); return answers.shift() ?? { status: 'declined' }; },
    secrets,
  });
  const flush = async () => { for (let index = 0; index < 20; index += 1) await Promise.resolve(); };
  return { logins, calls, saved, flush };
}

test('a saved password answers right away; a failing one asks with the reason', async () => {
  const key = sshPasswordKey('b1', 'web@1');
  const { logins, calls, flush } = setup([{ status: 'connected' }, { status: 'failed', failure: 'authenticationFailed' }], { [key]: 'pw' });
  logins.sync('b1', 'c1', [{ requestId: 'r1', host: 'web@1' }]);
  await flush();
  expect(calls[0].input).toEqual({ requestId: 'r1', password: 'pw', saved: true });
  expect(logins.prompts.get()).toEqual([]);
  logins.sync('b1', 'c1', [{ requestId: 'r2', host: 'web@1' }]);
  await flush();
  expect(logins.prompts.get()).toEqual([{ backendId: 'b1', conversationId: 'c1', requestId: 'r2', host: 'web@1', error: { failure: 'authenticationFailed', saved: true } }]);
  // Each request is handled once, even when synced again.
  logins.sync('b1', 'c1', [{ requestId: 'r2', host: 'web@1' }]);
  await flush();
  expect(calls).toHaveLength(2);
});

test('submitting logs in and remembers on request; declining and resolution close the prompt', async () => {
  const { logins, calls, saved, flush } = setup([{ status: 'failed', failure: 'other' }, { status: 'connected' }]);
  logins.sync('b1', 'c1', [{ requestId: 'r1', host: 'db' }, { requestId: 'r2', host: 'db2' }]);
  await flush();
  expect(logins.prompts.get().map((prompt) => prompt.requestId)).toEqual(['r1', 'r2']);
  const [first, second] = logins.prompts.get();
  await logins.submit(first, 'wrong', true);
  expect(logins.prompts.get()[0].error).toEqual({ failure: 'other' });
  await logins.submit(first, 'right', true);
  expect(saved[sshPasswordKey('b1', 'db')]).toBe('right');
  logins.decline(second);
  await flush();
  expect(calls.at(-1)?.input).toEqual({ requestId: 'r2' });
  expect(logins.prompts.get()).toEqual([]);
  logins.sync('b1', 'c1', [{ requestId: 'r3', host: 'db' }]);
  await flush();
  logins.sync('b1', 'c1', []);
  expect(logins.prompts.get()).toEqual([]);
});
