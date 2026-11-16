import { verifyMeshChain, verifyMeshNodeInfo, type MeshChain, type MeshNodeInfo, type MeshSignedDoc } from '@todex/protocol/mesh';
import type { StoredMeshGroup } from '@todex/protocol/meshClient';

type Verifiers = {
  chain: (docs: readonly MeshSignedDoc[]) => MeshChain;
  nodeInfo: (doc: MeshSignedDoc, publicKey: string) => MeshNodeInfo;
};

/**
 * The protocol's `storedChain` / `nodeInfosOf`, remembering each result by the
 * stored object it came from. Verifying a group's chain and node infos checks
 * every signature in plain JavaScript (about 150 ms on a phone for a small
 * group), and the reachability check, the settings page and every sync ask
 * again for data that has not changed. Stored chains and documents are never
 * edited in place (a change stores new arrays and objects), so a changed
 * group is verified afresh.
 */
export function createMeshVerifier(verify: Verifiers = { chain: verifyMeshChain, nodeInfo: verifyMeshNodeInfo }) {
  const chains = new WeakMap<MeshSignedDoc[], MeshChain | null>();
  const infos = new WeakMap<MeshSignedDoc, Map<string, MeshNodeInfo | null>>();

  function storedChain(group: StoredMeshGroup): MeshChain | null {
    if (!group.chain.length) return null;
    let chain = chains.get(group.chain);
    if (chain === undefined) {
      try {
        chain = verify.chain(group.chain);
      } catch {
        chain = null;
      }
      chains.set(group.chain, chain);
    }
    return chain && chain.groupId === group.groupId ? chain : null;
  }

  function nodeInfo(doc: MeshSignedDoc, publicKey: string): MeshNodeInfo | null {
    let byKey = infos.get(doc);
    if (!byKey) {
      byKey = new Map();
      infos.set(doc, byKey);
    }
    let info = byKey.get(publicKey);
    if (info === undefined) {
      try {
        info = verify.nodeInfo(doc, publicKey);
      } catch {
        // A document the roster key does not sign is ignored.
        info = null;
      }
      byKey.set(publicKey, info);
    }
    return info;
  }

  /** Verified info of every node of `chain`, as the protocol's `nodeInfosOf`. */
  function nodeInfosOf(group: StoredMeshGroup, chain: MeshChain): Map<string, MeshNodeInfo> {
    const result = new Map<string, MeshNodeInfo>();
    for (const member of chain.head.members) {
      if (member.kind !== 'node') continue;
      const doc = group.nodeInfos[member.id];
      const info = doc ? nodeInfo(doc, member.publicKey) : null;
      if (info) result.set(member.id, info);
    }
    return result;
  }

  return { storedChain, nodeInfosOf };
}

export const { storedChain, nodeInfosOf } = createMeshVerifier();
