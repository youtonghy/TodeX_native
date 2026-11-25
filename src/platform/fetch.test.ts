import { perfRequestName } from './fetch';

describe('perfRequestName', () => {
  it('names a request by its path, never its address', () => {
    expect(perfRequestName('http://192.168.1.20:7345/v2/sealed')).toBe('/v2/sealed');
    expect(perfRequestName(new URL('https://example.test/v2/transport-policy?x=1'))).toBe('/v2/transport-policy');
  });

  it('names a relayed request by its path at the target, never the relay ticket', () => {
    const ticket = 'dev_abc.1767225600000.c2lnbmF0dXJl';
    const name = perfRequestName(`http://10.0.0.8:7345/v2/mesh/relay/node_target/${ticket}/v2/sealed`);
    expect(name).toBe('relay /v2/sealed');
    expect(name).not.toContain(ticket);
    expect(perfRequestName(`http://10.0.0.8:7345/v2/mesh/relay/node_target/${ticket}`)).toBe('relay /');
  });

  it('does not throw on an unparsable address', () => {
    expect(perfRequestName('not a url')).toBe('request');
  });
});
