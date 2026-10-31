import { checkBackendReachable } from './reachability';

const respond = (body: string, status = 200) => async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(body, { status, headers: { 'Content-Type': 'application/json' } });

test('a TodeX backend answering /v2/version is reachable', async () => {
  const fetchImpl = jest.fn(respond(JSON.stringify({ name: 'todex-agentd', version: '0.9.1', deployment: 'container' })));
  const result = await checkBackendReachable('192.168.1.20:7345', { fetchImpl });
  expect(result).toEqual({ ok: true, origin: 'http://192.168.1.20:7345', version: '0.9.1', deployment: 'container' });
  expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://192.168.1.20:7345/v2/version');
});

test('invalid addresses, other servers and network failures are told apart', async () => {
  const unused = jest.fn(respond('{}'));
  expect(await checkBackendReachable('   ', { fetchImpl: unused })).toMatchObject({ ok: false, reason: 'invalid_url' });
  expect(await checkBackendReachable('http://[bad', { fetchImpl: unused })).toMatchObject({ ok: false, reason: 'invalid_url' });
  expect(unused).not.toHaveBeenCalled();
  expect(await checkBackendReachable('http://h', { fetchImpl: respond('<html>') })).toMatchObject({ ok: false, reason: 'not_todex' });
  expect(await checkBackendReachable('http://h', { fetchImpl: respond('{}', 404) })).toMatchObject({ ok: false, reason: 'not_todex' });
  const offline = async () => { throw new TypeError('Network request failed'); };
  expect(await checkBackendReachable('http://h', { fetchImpl: offline })).toMatchObject({ ok: false, reason: 'unreachable' });
});
