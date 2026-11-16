import { encodeMeshInvite } from '@todex/protocol/mesh';
import { readScannedCode, returnsToOrigin } from './scannedCode';

const invite = encodeMeshInvite({
  groupId: 'grp_AAAAAAAAAAAAAAAAAAAAAA',
  name: '家里',
  nodes: [{ nodeId: 'node_AAAAAAAAAAAAAAAA', name: 'nas', urls: ['http://192.168.1.20:7345'] }],
});

describe('readScannedCode', () => {
  it('reads a group invite and sends it to the group screen', () => {
    const code = readScannedCode(`  ${invite}\n`);
    expect(code).toEqual({ kind: 'meshInvite', invite, target: '/settings/mesh' });
    expect(code && returnsToOrigin(code, 'mesh')).toBe(true);
    expect(code && returnsToOrigin(code, 'backend')).toBe(false);
  });

  it('reads a pairing link or a bare address and sends it to Add backend', () => {
    const link = JSON.stringify({ kind: 'todex-pairing-link', version: 2, serverUrl: 'http://192.168.1.20:7345' });
    expect(readScannedCode(link)).toEqual({ kind: 'pairing', url: 'http://192.168.1.20:7345', target: '/backends/add' });
    const code = readScannedCode('http://10.0.0.2:7345');
    expect(code?.kind).toBe('pairing');
    expect(code && returnsToOrigin(code, 'backend')).toBe(true);
  });

  it('refuses other codes and broken invites', () => {
    expect(readScannedCode('WIFI:S:home;T:WPA;P:secret;;')).toBeNull();
    expect(readScannedCode('{"kind":"todex-mesh-invite","version":1,"groupId":"grp_x","nodes":[]}')).toBeNull();
  });
});
