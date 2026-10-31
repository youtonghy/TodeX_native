import { DevicePairingError, DevicePairingRetryableError, type DevicePairingRequest, type DevicePairingResult } from '@todex/protocol/devicePairing';
import { PairingFlow, type PairingFlowDeps } from './pairingFlow';

/** Timers that run only when the test advances them. */
function manualClock(start = 1_000_000) {
  let now = start;
  let timers: { at: number; callback: () => void; id: number }[] = [];
  let nextId = 0;
  return {
    now: () => now,
    setTimeout: (callback: () => void, ms: number) => {
      const id = nextId++;
      timers.push({ at: now + ms, callback, id });
      return id;
    },
    clearTimeout: (handle: unknown) => { timers = timers.filter((timer) => timer.id !== handle); },
    /** Advances time, running due timers in order and letting their promises settle. */
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > target) break;
        timers.shift();
        now = next.at;
        next.callback();
        for (let index = 0; index < 5; index += 1) await Promise.resolve();
      }
      now = target;
    },
  };
}

function setup(results: (DevicePairingResult | Error)[], options: { expiresIn?: number } = {}) {
  const clock = manualClock();
  const cancel = jest.fn(async () => undefined);
  const poll = jest.fn(async (): Promise<DevicePairingResult> => {
    const next = results.shift();
    if (!next) return { status: 'pending' };
    if (next instanceof Error) throw next;
    return next;
  });
  const request: DevicePairingRequest = {
    requestId: 'r',
    verificationCode: 'ABCDE-12345',
    transportFingerprint: 'AAAA-BBBB-CCCC-DDDD',
    expiresAt: clock.now() + (options.expiresIn ?? 300_000),
    pollIntervalMs: 1000,
    poll,
    cancel,
  };
  const begin = jest.fn<Promise<DevicePairingRequest>, Parameters<PairingFlowDeps['begin']>>(async () => request);
  const deps: PairingFlowDeps = {
    begin,
    fetchDeployment: async () => 'container',
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  };
  const approved = jest.fn(async () => undefined);
  const flow = new PairingFlow({ serverUrl: 'http://10.0.0.2:7345', deviceSecret: '' }, 'Pixel', approved, deps);
  return { flow, clock, poll, cancel, begin, approved };
}

const flush = async () => { for (let index = 0; index < 5; index += 1) await Promise.resolve(); };

test('shows the code, polls until approval, and hands over the new key and pin', async () => {
  const pin = { encryptionProtocol: 'ml-kem-768' as const, encryptionPublicKey: 'pub' };
  const { flow, clock, poll, approved, cancel } = setup([{ status: 'pending' }, { status: 'approved', deviceId: 'dev_x', pin }]);
  await flow.start();
  await flush();
  expect(flow.state.get()).toMatchObject({ phase: 'pending', verificationCode: 'ABCDE-12345', deployment: 'container', remainingSeconds: 300, totalSeconds: 300 });
  await clock.advance(1000);
  expect(poll).toHaveBeenCalledTimes(1);
  await clock.advance(1000);
  expect(flow.state.get().phase).toBe('approved');
  expect(approved).toHaveBeenCalledWith(expect.objectContaining({ ...pin, transportVerified: true, deviceSecret: expect.any(String) }));
  expect(cancel).not.toHaveBeenCalled();
});

test('re-pairing reuses the stored device key', async () => {
  const { begin } = setup([]);
  const { generateDeviceIdentity } = jest.requireActual('@todex/protocol/deviceAuth') as typeof import('@todex/protocol/deviceAuth');
  const identity = generateDeviceIdentity();
  const clock = manualClock();
  const flow = new PairingFlow({ serverUrl: 'http://h', deviceSecret: identity.secretKey }, 'Pixel', async () => undefined, {
    begin, fetchDeployment: async () => 'host', now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  });
  await flow.start();
  expect(begin.mock.calls[0]?.[2]).toMatchObject({ deviceId: identity.deviceId });
});

test('transient failures back off (honouring Retry-After) and keep polling', async () => {
  const { flow, clock, poll } = setup([new DevicePairingRetryableError('busy', 'tooMany', 3000), { status: 'rejected' }]);
  await flow.start();
  await clock.advance(1000);
  expect(poll).toHaveBeenCalledTimes(1);
  await clock.advance(2999);
  expect(poll).toHaveBeenCalledTimes(1);
  await clock.advance(1);
  expect(poll).toHaveBeenCalledTimes(2);
  expect(flow.state.get().phase).toBe('rejected');
});

test('a permanent error ends the attempt with its message and withdraws the request', async () => {
  const { flow, clock, cancel } = setup([new DevicePairingError('checksum failed', 'checksum')]);
  await flow.start();
  await clock.advance(1000);
  expect(flow.state.get()).toMatchObject({ phase: 'error', error: 'checksum failed' });
  expect(cancel).toHaveBeenCalledTimes(1);
});

test('expiry and cancel withdraw the request', async () => {
  const expiring = setup([], { expiresIn: 3000 });
  await expiring.flow.start();
  await expiring.clock.advance(3000);
  expect(expiring.flow.state.get().phase).toBe('expired');
  expect(expiring.cancel).toHaveBeenCalledTimes(1);

  const cancelled = setup([]);
  await cancelled.flow.start();
  cancelled.flow.cancel();
  expect(cancelled.flow.state.get().phase).toBe('cancelled');
  expect(cancelled.cancel).toHaveBeenCalledTimes(1);
  await cancelled.clock.advance(10_000);
  expect(cancelled.poll).not.toHaveBeenCalled();
});

test('cancelling while the approval is being saved keeps the approval', async () => {
  const pin = { encryptionProtocol: 'ml-kem-768' as const, encryptionPublicKey: 'pub' };
  const { flow, clock, cancel, approved } = setup([{ status: 'approved', deviceId: 'dev_x', pin }]);
  let release: () => void = () => undefined;
  approved.mockImplementation(() => new Promise<undefined>((resolve) => { release = () => resolve(undefined); }));
  await flow.start();
  await clock.advance(1000);
  flow.cancel();
  release();
  await flush();
  expect(flow.state.get().phase).toBe('approved');
  expect(cancel).not.toHaveBeenCalled();
});
