import { MESH_ROSTER_TYPE, type MeshChain, type MeshNodeInfo, type MeshRosterBody, type MeshSignedDoc } from '@todex/protocol/mesh';
import type { StoredMeshGroup } from '@todex/protocol/meshClient';
import { createMeshVerifier } from './meshVerify';

const doc = (body: string): MeshSignedDoc => ({ body, sig: 'sig' });

const head: MeshRosterBody = {
  type: MESH_ROSTER_TYPE, v: 1, groupId: 'g1', version: 1, prev: null, name: 'G', signer: 'd', signedAt: 0, recovery: null,
  members: [{ id: 'n1', kind: 'node', name: 'Node', publicKey: 'pk1', addedAt: 0, addedBy: 'd' }],
};
const chain: MeshChain = { groupId: 'g1', docs: [], bodies: [head], head, headHash: new Uint8Array() };
const info: MeshNodeInfo = {
  nodeId: 'n1', publicKey: 'pk1', seq: 1, name: 'Node', transportProtocol: 'none', transportPublicKey: '', urls: ['http://a'], signedAt: 0,
};
const group = (over: Partial<StoredMeshGroup> = {}): StoredMeshGroup => ({
  groupId: 'g1', name: 'G', chain: [doc('c1')], nodeInfos: { n1: doc('i1') }, nodeUrls: {}, deviceId: 'd', joinedAt: 0, ...over,
});

function setup() {
  const calls = { chain: 0, nodeInfo: 0 };
  const verifier = createMeshVerifier({
    chain: () => { calls.chain += 1; return chain; },
    nodeInfo: (_doc, publicKey) => {
      calls.nodeInfo += 1;
      if (publicKey !== 'pk1') throw new Error('bad key');
      return info;
    },
  });
  return { calls, verifier };
}

test('verifies a stored chain and its node infos once while they stay the same', () => {
  const { calls, verifier } = setup();
  const stored = group();
  for (let i = 0; i < 3; i += 1) {
    expect(verifier.storedChain(stored)).toBe(chain);
    expect(verifier.nodeInfosOf(stored, chain).get('n1')).toBe(info);
  }
  expect(calls).toEqual({ chain: 1, nodeInfo: 1 });
});

test('verifies again once the chain or a node info is replaced', () => {
  const { calls, verifier } = setup();
  const stored = group();
  verifier.storedChain(stored);
  verifier.nodeInfosOf(stored, chain);
  const changed = group({ chain: [doc('c1'), doc('c2')], nodeInfos: { n1: doc('i2') } });
  verifier.storedChain(changed);
  verifier.nodeInfosOf(changed, chain);
  expect(calls).toEqual({ chain: 2, nodeInfo: 2 });
});

test('keeps rejecting what fails verification, an empty chain and another group', () => {
  let attempts = 0;
  const failing = createMeshVerifier({
    chain: () => { attempts += 1; throw new Error('bad signature'); },
    nodeInfo: () => { throw new Error('bad signature'); },
  });
  const stored = group();
  expect(failing.storedChain(stored)).toBeNull();
  expect(failing.storedChain(stored)).toBeNull();
  expect(attempts).toBe(1);
  expect(failing.nodeInfosOf(stored, chain).size).toBe(0);
  const { verifier } = setup();
  expect(verifier.storedChain(group({ groupId: 'g2' }))).toBeNull();
  expect(verifier.storedChain(group({ chain: [] }))).toBeNull();
});
