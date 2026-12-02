import type { ManagedHost, SshHost } from '@todex/protocol/ssh';
import { SshHosts, SshTerminalList, type SshHostsApi } from './sshHosts';

function fakeApi() {
  let hosts: SshHost[] = [{ alias: 'web', source: 'sshConfig', agentAccess: false }];
  const calls: string[] = [];
  const managed = (host: ManagedHost): SshHost => ({ alias: host.alias, source: 'managed', agentAccess: false, managed: host });
  const api: SshHostsApi = {
    listSshHosts: async () => ({ hosts, ftpSites: [], localTerminal: true }),
    createSshHost: async (host) => { calls.push(`create ${host.alias}`); hosts = [...hosts, managed(host)]; return { host }; },
    updateSshHost: async (alias, host) => { calls.push(`update ${alias}`); hosts = hosts.map((item) => (item.alias === alias ? managed(host) : item)); return { host }; },
    deleteSshHost: async (alias) => { calls.push(`delete ${alias}`); hosts = hosts.filter((item) => item.alias !== alias); return { deleted: true }; },
    testSshHost: async (alias, password) => ({ ok: password === 'pw', durationMs: 5, ...(password === 'pw' ? {} : { failure: 'authenticationFailed' as const }) }),
    disconnectSshHost: async () => ({ disconnected: true }),
    setSshHostAgentAccess: async (alias, enabled) => ({ alias, agentAccess: enabled }),
    importSshHosts: async (text) => {
      calls.push('import');
      const created: ManagedHost[] = text.includes('Host prod') ? [{ alias: 'prod', hostName: '203.0.113.10' }] : [];
      hosts = [...hosts, ...created.map(managed)];
      return { hosts: created, errors: text.includes('Match') ? ['Match blocks are not supported'] : [] };
    },
  };
  return { api, calls };
}

test('hosts are listed, added, renamed, removed and tested per backend', async () => {
  const { api, calls } = fakeApi();
  const hosts = new SshHosts((backendId) => (backendId === 'b1' ? api : null));
  await hosts.refresh('b1');
  expect(hosts.get('b1')).toMatchObject({ status: 'ready', localTerminal: true });
  await hosts.save('b1', { alias: 'db', hostName: '10.0.0.2', authMethod: 'password' });
  await hosts.save('b1', { alias: 'db2', hostName: '10.0.0.2' }, 'db');
  expect(hosts.get('b1').hosts.map((host) => host.alias)).toEqual(['web', 'db2']);
  await hosts.setAgentAccess('b1', 'web', true);
  expect(hosts.get('b1').hosts[0].agentAccess).toBe(true);
  await hosts.remove('b1', 'db2');
  expect(hosts.get('b1').hosts.map((host) => host.alias)).toEqual(['web']);
  expect(calls).toEqual(['create db', 'update db', 'delete db2']);
  expect((await hosts.test('b1', 'web', 'pw')).ok).toBe(true);
  await expect(hosts.remove('b2', 'web')).rejects.toThrow();
  await hosts.refresh('b2');
  expect(hosts.get('b2').status).toBe('idle');
});

test('the client\'s SSH terminals are remembered per backend with backend-safe ids', async () => {
  const stored: Record<string, unknown> = {};
  const kv = { getJson: async (key: string) => stored[key] ?? null, setJson: async (key: string, value: unknown) => { stored[key] = value; }, remove: async () => undefined };
  const list = new SshTerminalList(kv, () => 1000, () => 'abc');
  const entry = list.add('b1', 'user@web:22');
  expect(entry.id).toBe('term_ssh_user_web_22_rsabc');
  list.add('b1', 'Local');
  list.remove('b1', entry.id);
  const reloaded = new SshTerminalList(kv);
  await reloaded.hydrate();
  expect(reloaded.byBackend.get().b1.map((item) => item.host)).toEqual(['Local']);
});

test('an ssh_config import lists the new hosts and reports what it skipped', async () => {
  const { api } = fakeApi();
  const hosts = new SshHosts(() => api);
  await hosts.refresh('b1');
  const result = await hosts.importConfig('b1', 'Host prod\n  HostName 203.0.113.10\nMatch all');
  expect(result.errors).toHaveLength(1);
  expect(hosts.get('b1').hosts.map((host) => host.alias)).toEqual(['web', 'prod']);
});
