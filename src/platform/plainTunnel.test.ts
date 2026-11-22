import { createPlainTunnel, isAtsLocalHost, throughTunnel, tunnelTarget } from './plainTunnel';

const native = { open: jest.fn(async () => 50123) };
const ios = { os: 'ios', native };

describe('plain tunnel', () => {
  beforeEach(() => native.open.mockClear());

  it('leaves addresses ATS already allows alone', () => {
    for (const host of ['localhost', '127.0.0.1', '10.0.0.2', '172.20.0.1', '192.168.8.216', '169.254.1.2', 'nas.local', 'nas', '[::1]', '[fe80::1]', '[fd00::5]']) {
      expect(isAtsLocalHost(host)).toBe(true);
    }
    for (const host of ['157.254.234.114', '172.32.0.1', '100.115.1.141', 'example.com', '[2001:db8::1]']) {
      expect(isAtsLocalHost(host)).toBe(false);
    }
  });

  it('takes only plain http and ws to a public address on iOS', () => {
    expect(tunnelTarget('http://157.254.234.114:7345/health', ios)).toEqual({ host: '157.254.234.114', port: 7345 });
    expect(tunnelTarget('ws://example.com/v2/ws?tv=2', ios)).toEqual({ host: 'example.com', port: 80 });
    expect(tunnelTarget('https://157.254.234.114:7345/health', ios)).toBeNull();
    expect(tunnelTarget('http://192.168.8.216:7345/health', ios)).toBeNull();
    expect(tunnelTarget('todex-ipc://local/health', ios)).toBeNull();
    expect(tunnelTarget('http://157.254.234.114:7345/health', { os: 'android', native })).toBeNull();
    // A build without the module goes direct.
    expect(tunnelTarget('http://157.254.234.114:7345/health', { os: 'ios', native: null })).toBeNull();
  });

  it('keeps the path, query and scheme when dialling the loopback port', () => {
    expect(throughTunnel('ws://157.254.234.114:7345/v2/ws?tv=2&enc=x', 50123)).toBe('ws://127.0.0.1:50123/v2/ws?tv=2&enc=x');
    expect(throughTunnel('http://example.com/v2/sealed', 50123)).toBe('http://127.0.0.1:50123/v2/sealed');
  });

  it('fetches through the tunnel and lets the socket use the port it opened', async () => {
    const tunnel = createPlainTunnel(ios);
    const base = jest.fn(async () => new Response('ok'));
    const tunnelled = tunnel.wrapFetch(base as unknown as typeof fetch);
    await tunnelled('http://192.168.8.216:7345/health');
    expect(base).toHaveBeenLastCalledWith('http://192.168.8.216:7345/health', undefined);
    const init = { method: 'POST' };
    await tunnelled('http://157.254.234.114:7345/v2/sealed', init);
    expect(native.open).toHaveBeenCalledWith('157.254.234.114', 7345);
    expect(base).toHaveBeenLastCalledWith('http://127.0.0.1:50123/v2/sealed', init);

    const opened: string[] = [];
    class FakeSocket {
      constructor(url: string) { opened.push(url); }
    }
    const Socket = tunnel.wrapWebSocket(FakeSocket as unknown as typeof WebSocket);
    new Socket('ws://157.254.234.114:7345/v2/ws?tv=2');
    new Socket('ws://192.168.8.216:7345/v2/ws');
    expect(opened).toEqual(['ws://127.0.0.1:50123/v2/ws?tv=2', 'ws://192.168.8.216:7345/v2/ws']);
  });

  it('opens the tunnel for a socket that comes first, which then goes direct once', async () => {
    const tunnel = createPlainTunnel(ios);
    const opened: string[] = [];
    class FakeSocket {
      constructor(url: string) { opened.push(url); }
    }
    const Socket = tunnel.wrapWebSocket(FakeSocket as unknown as typeof WebSocket);
    new Socket('ws://157.254.234.114:7345/v2/ws');
    await Promise.resolve();
    new Socket('ws://157.254.234.114:7345/v2/ws');
    expect(native.open).toHaveBeenCalledTimes(1);
    expect(opened).toEqual(['ws://157.254.234.114:7345/v2/ws', 'ws://127.0.0.1:50123/v2/ws']);
  });
});
