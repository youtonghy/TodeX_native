import { verifyMeshChain, verifyMeshNodeInfo } from '@todex/protocol/mesh';
import { createMeshVerifier } from '@todex/protocol/meshVerify';
import { perfTime } from '../dev/jsBlockProbe';

/**
 * The protocol's remembering `storedChain` / `nodeInfosOf`, and verifiers for
 * its `mergeNodeState`. Verifying a group's chain and node infos checks every
 * signature in plain JavaScript (about 150 ms on a phone for a small group),
 * and the reachability check, the settings page and every sync ask again for
 * data that has not changed; each set of documents is verified once (see
 * `createMeshVerifier`). The checks that do run are timed for the JS block
 * probe.
 */
export const { storedChain, nodeInfosOf, verifiers: meshVerifiers } = createMeshVerifier({
  chain: (docs) => perfTime('mesh verify chain', () => verifyMeshChain(docs)),
  nodeInfo: (doc, publicKey) => perfTime('mesh verify node info', () => verifyMeshNodeInfo(doc, publicKey)),
});
