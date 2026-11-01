import { ModelCatalog, permissionModes, resolveRunModes, type PermissionConfig } from './models';

const config: PermissionConfig = { modes: ['full-access', 'ask', 'auto'], defaultMode: 'auto', supportsPlan: true };

test('modes follow the menu order and only what the agent declares', () => {
  expect(permissionModes(config)).toEqual(['ask', 'auto', 'full-access']);
  expect(permissionModes(undefined)).toEqual([]);
});

test('remembered modes win while the agent still supports them', () => {
  expect(resolveRunModes(config, { permissionMode: 'full-access', workMode: 'plan' })).toEqual({ permissionMode: 'full-access', workMode: 'plan' });
  expect(resolveRunModes(config, { permissionMode: 'accept-edits', workMode: 'plan' })).toEqual({ permissionMode: 'auto', workMode: 'plan' });
  expect(resolveRunModes({ ...config, supportsPlan: false }, { permissionMode: 'ask', workMode: 'plan' })).toEqual({ permissionMode: 'ask', workMode: 'implement' });
});

test('without a usable default the first offered mode applies, and none when the agent offers none', () => {
  expect(resolveRunModes({ modes: ['auto', 'ask'] }, undefined)).toEqual({ permissionMode: 'ask', workMode: 'implement' });
  expect(resolveRunModes(undefined, undefined)).toEqual({ permissionMode: null, workMode: 'implement' });
});

test('run modes are remembered per backend and agent and survive a restart', async () => {
  const saved = new Map<string, unknown>();
  const kv = { getJson: async (key: string) => saved.get(key), setJson: async (key: string, value: unknown) => { saved.set(key, value); }, remove: async () => {} };
  const links = { link: () => undefined, listen: () => () => {} };
  const first = new ModelCatalog(links, kv);
  first.rememberRunModes('b1', 'codex', { permissionMode: 'auto', workMode: 'plan' });
  saved.set('chat.runModes.v1', { ...(saved.get('chat.runModes.v1') as object), 'b1:pi': { permissionMode: 'bogus', workMode: 'plan' } });
  const second = new ModelCatalog(links, kv);
  second.attach();
  await Promise.resolve();
  await Promise.resolve();
  expect(second.rememberedRunModes('b1', 'codex')).toEqual({ permissionMode: 'auto', workMode: 'plan' });
  expect(second.rememberedRunModes('b1', 'pi')).toBeUndefined();
});
