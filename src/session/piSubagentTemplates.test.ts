import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { PiSubagentTemplateDocument } from '@todex/protocol/v2';
import { setAt, type SettingsNotice } from './cliSettings';
import {
  PI_SUBAGENT_TEMPLATE_FILE,
  PI_SUBAGENT_TEMPLATE_SKELETON,
  PiSubagentTemplateEditor,
  PiSubagentTemplates,
  formFrontMatter,
  type PiSubagentTemplateEditorApi,
  type PiSubagentTemplatesApi,
} from './piSubagentTemplates';

function httpError(status: number): ConnectionError {
  const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'failed', `HTTP ${status}`);
  error.httpStatus = status;
  return error;
}

test('template file names follow the backend\'s rule', () => {
  for (const name of ['auditor', 'code-review_2', 'v1.2']) expect(PI_SUBAGENT_TEMPLATE_FILE.test(name)).toBe(true);
  for (const name of ['', '.hidden', 'a/b', 'has space', 'x'.repeat(101), 'naïve']) expect(PI_SUBAGENT_TEMPLATE_FILE.test(name)).toBe(false);
});

test('a new template needs a valid file name and starts from the skeleton', () => {
  const editor = new PiSubagentTemplateEditor(undefined, () => null, () => undefined);
  expect(editor.state.get().source).toBe(PI_SUBAGENT_TEMPLATE_SKELETON);
  expect(editor.canSave()).toBe(false);
  editor.update((state) => ({ ...state, fileName: '.x' }));
  expect(editor.canSave()).toBe(false);
  editor.update((state) => ({ ...state, fileName: 'auditor' }));
  expect(editor.canSave()).toBe(true);
});

const templateDoc = (revision: string, frontMatter: Record<string, unknown>, body = 'You audit.'): PiSubagentTemplateDocument => ({
  file: 'auditor', path: '/h/.pi/agent/agents/auditor.md', revision, content: '---\n---\n', frontMatter, body,
});

test('a stale template takes the new revision in with the form edits replayed', async () => {
  const getPiSubagentTemplate = jest.fn<Promise<PiSubagentTemplateDocument>, [string]>()
    .mockResolvedValueOnce(templateDoc('r1', { description: 'old', tools: ['read', 'grep'] }))
    .mockResolvedValueOnce(templateDoc('r2', { description: 'changed elsewhere', tools: ['read', 'grep'], model: 'a/b' }));
  const api: PiSubagentTemplateEditorApi = {
    getPiSubagentTemplate,
    createPiSubagentTemplate: jest.fn(async () => templateDoc('r1', {})),
    updatePiSubagentTemplate: jest.fn(async () => { throw httpError(409); }),
  };
  const notices: SettingsNotice[] = [];
  const editor = new PiSubagentTemplateEditor('auditor', () => api, (notice) => notices.push(notice));
  await editor.load();
  // A YAML tool list shows as one line, and is unchanged until edited.
  expect(editor.state.get().draft.tools).toBe('read, grep');
  expect(editor.dirty()).toBe(false);
  editor.update((state) => ({ ...state, draft: setAt(state.draft, ['thinking'], 'high') }));
  expect(editor.patch()).toEqual({ thinking: 'high' });
  expect(await editor.save()).toBe(false);
  expect(api.updatePiSubagentTemplate).toHaveBeenCalledWith('auditor', 'r1', { frontMatter: { thinking: 'high' }, body: 'You audit.' });
  expect(notices).toEqual([{ status: 'warning', title: expect.any(String) }]);
  const state = editor.state.get();
  expect(state.doc?.revision).toBe('r2');
  expect(state.draft).toEqual({ description: 'changed elsewhere', tools: 'read, grep', model: 'a/b', thinking: 'high' });
  expect(formFrontMatter(null)).toEqual({});
});

test('a backend without template management hides the section; switching a template off writes enabled: false', async () => {
  const unsupported: PiSubagentTemplatesApi = {
    listPiSubagentTemplates: jest.fn(async () => { throw httpError(404); }),
    getPiSubagentTemplate: jest.fn(),
    updatePiSubagentTemplate: jest.fn(),
    deletePiSubagentTemplate: jest.fn(),
    setPiBuiltInSubagent: jest.fn(),
  };
  const old = new PiSubagentTemplates(() => unsupported, () => undefined);
  await old.load();
  expect(old.state.get()).toMatchObject({ unsupported: true, loadError: undefined });

  const api: PiSubagentTemplatesApi = {
    listPiSubagentTemplates: jest.fn(async () => ({ dir: '/agents', templates: [], builtIns: [] })),
    getPiSubagentTemplate: jest.fn(async () => templateDoc('r1', {}, 'body')),
    updatePiSubagentTemplate: jest.fn(async () => templateDoc('r2', { enabled: false }, 'body')),
    deletePiSubagentTemplate: jest.fn(async () => undefined),
    setPiBuiltInSubagent: jest.fn(),
  };
  const templates = new PiSubagentTemplates(() => api, () => undefined);
  await templates.setEnabled({ file: 'auditor', name: 'auditor', enabled: true, overridesBuiltIn: false }, false);
  expect(api.updatePiSubagentTemplate).toHaveBeenCalledWith('auditor', 'r1', { frontMatter: { enabled: false }, body: 'body' });
  expect(templates.state.get().busy).toBeUndefined();
});
