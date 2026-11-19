import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import type { WorkspaceRecord } from '@todex/protocol/todex';
import { t } from '../i18n';
import { WorkspaceEditor, folderName, sidebarOrder } from './workspaces';

const record = (id: string, extra: Partial<WorkspaceRecord> = {}): WorkspaceRecord => ({
  id, name: id, path: `/w/${id}`, sessionId: `cdxs_${id}`, tenantId: 'local', threadId: '', model: '', approvalPolicy: 'on-request',
  sandboxMode: 'workspace-write', createdAt: 1, updatedAt: 1, ...extra,
});

/** A backend holding `records`; `deletes` says whether it reports deletions (newer backends). */
function setup(records: WorkspaceRecord[], options: { deletes?: boolean; rejected?: { path: string; message: string }[]; deleteStatus?: number } = {}) {
  const requests: { method: string; path: string; body?: unknown }[] = [];
  const json = (status: number, value: unknown): SecureResponse => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(value)) });
  const fetch = async (request: SecureRequest): Promise<SecureResponse> => {
    const body = typeof request.body === 'string' ? JSON.parse(request.body) as unknown : undefined;
    requests.push({ method: request.method, path: request.path, ...(body ? { body } : {}) });
    if (request.path === '/v2/workspaces') {
      return json(200, { workspaces: records, ...(options.deletes === false ? {} : { deleted: [] }), ...(request.method === 'PUT' && options.rejected ? { rejected: options.rejected } : {}) });
    }
    if (request.method === 'DELETE') return json(options.deleteStatus ?? 200, { deleted: true });
    return json(404, {});
  };
  const changed: string[] = [];
  const editor = new WorkspaceEditor({ link: () => ({ fetch }) }, (backendId) => changed.push(backendId), () => 1000);
  const sent = () => requests.filter((request) => request.method === 'PUT').map((request) => {
    const body = request.body;
    return body && typeof body === 'object' && 'workspaces' in body && Array.isArray(body.workspaces) ? body.workspaces as WorkspaceRecord[] : [];
  });
  return { editor, requests, sent, changed };
}

test('a new workspace is named after its folder, goes last, and is the only record sent', async () => {
  const { editor, sent, changed } = setup([record('a', { sortOrder: 0 }), record('b', { sortOrder: 4 })]);
  await editor.create('b1', { name: ' ', path: '/w/new-app/' });
  const [batch] = sent();
  expect(batch).toHaveLength(1);
  expect(batch?.[0]).toMatchObject({ name: 'new-app', path: '/w/new-app/', sortOrder: 5, createdAt: 1000, updatedAt: 1000 });
  expect(changed).toEqual(['b1']);
  expect(folderName('/w/x/')).toBe('x');
});

test('an edit reads the backend\'s current record and sends only it, newer', async () => {
  const { editor, sent } = setup([record('a', { tags: ['old'], groupId: 'g', groupName: 'Team' }), record('b')]);
  await editor.update('b1', 'a', { name: ' Renamed ', tags: ['Rust', 'rust', ' '] });
  expect(sent()).toEqual([[expect.objectContaining({ id: 'a', name: 'Renamed', tags: ['Rust'], groupId: 'g', groupName: 'Team', updatedAt: 1000 })]]);
});

test('a backend that does not report deletions is not asked to delete; a newer one is, and a missing record is fine', async () => {
  const old = setup([record('a')], { deletes: false });
  await expect(old.editor.remove('b1', 'a')).rejects.toThrow(t('workspace.deleteNeedsUpgrade'));
  expect(old.requests.some((request) => request.method === 'DELETE')).toBe(false);

  const current = setup([record('a')]);
  await current.editor.remove('b1', 'a');
  expect(current.requests.at(-1)).toEqual({ method: 'DELETE', path: '/v2/workspaces/a' });
  expect(current.changed).toEqual(['b1']);
  await expect(setup([record('a')], { deleteStatus: 404 }).editor.remove('b1', 'a')).resolves.toBeUndefined();
});

test('grouping two workspaces names the group after both and sends only the records that changed', async () => {
  const { editor, sent } = setup([
    record('web-app', { name: 'web-app', sortOrder: 0 }),
    record('docs', { name: 'docs', sortOrder: 1 }),
    record('web-api', { name: 'web-api', sortOrder: 2 }),
  ]);
  await editor.layout('b1', { kind: 'groupWith', workspaceId: 'web-api', otherId: 'web-app' });
  const [batch = []] = sent();
  const grouped = batch.filter((item) => item.groupId);
  expect(grouped.map((item) => item.id).sort()).toEqual(['web-api', 'web-app']);
  expect(new Set(grouped.map((item) => item.groupId)).size).toBe(1);
  expect(grouped[0]?.groupName).toBe('web-ap');
  expect(batch.every((item) => item.updatedAt === 1000)).toBe(true);
  // The group sits where its target was; the others keep their order behind it.
  expect(sidebarOrder(batch.length === 3 ? batch : []).map((item) => item.id)).toEqual(['web-app', 'web-api', 'docs']);
});

test('leaving a group clears its fields; a refused record fails the change with the backend\'s reason', async () => {
  const grouped = { groupId: 'g', groupName: 'Team' };
  const { editor, sent } = setup([record('a', { ...grouped, sortOrder: 0 }), record('b', { ...grouped, sortOrder: 1 }), record('c', { ...grouped, sortOrder: 2 })]);
  await editor.layout('b1', { kind: 'leave', workspaceId: 'c' });
  const [batch = []] = sent();
  const left = batch.find((item) => item.id === 'c');
  expect(left).toBeDefined();
  expect(left?.groupId).toBeUndefined();
  expect(left?.groupName).toBeUndefined();

  const refused = setup([record('a')], { rejected: [{ path: '/w/a', message: 'workspace path not found' }] });
  await expect(refused.editor.update('b1', 'a', { name: 'x' })).rejects.toThrow('workspace path not found');
});

test('moving a workspace to another directory replaces its record, where the backend reports deletions', async () => {
  const { editor, sent, requests } = setup([record('a')]);
  await editor.update('b1', 'a', { path: '/w/elsewhere' });
  expect(sent()).toEqual([[expect.objectContaining({ id: 'a', path: '/w/elsewhere' })]]);
  expect(requests.at(-1)).toEqual({ method: 'DELETE', path: '/v2/workspaces/a' });
  // The same path is no move.
  const same = setup([record('a')]);
  await same.editor.update('b1', 'a', { path: '/w/a', name: 'x' });
  expect(same.requests.some((request) => request.method === 'DELETE')).toBe(false);

  const old = setup([record('a')], { deletes: false });
  await expect(old.editor.update('b1', 'a', { path: '/w/elsewhere' })).rejects.toThrow(t('workspace.deleteNeedsUpgrade'));
  expect(old.sent()).toEqual([]);
});
