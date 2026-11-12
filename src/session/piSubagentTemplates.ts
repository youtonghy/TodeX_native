import { ConnectionError, isConflictError } from '@todex/protocol/connectionError';
import type {
  PiSubagentTemplateDocument,
  PiSubagentTemplateInput,
  PiSubagentTemplateList,
  PiSubagentTemplateSummary,
  V2ApiClient,
} from '@todex/protocol/v2';
import { t } from '../i18n';
import { applyMergePatch, mergePatch, type FieldGroup, type Notify, type SettingsObject } from './cliSettings';
import { THINKING_LEVELS } from './piPlugins';
import { createStore, type Store } from './store';

/*
 * The global agent types of `@tintinweb/pi-subagents`
 * (`<pi_dir>/agents/*.md`), ported from the desktop's
 * `components/cli/PiSubagentTemplates.tsx` and the template constants of
 * `lib/piPlugins.ts`: built-in agents switched on and off, custom templates
 * created, edited (form or source view) and deleted.
 */

/** A template's file name, as the backend accepts it. */
export const PI_SUBAGENT_TEMPLATE_FILE = /^(?!\.)[A-Za-z0-9._-]{1,100}$/;

/** The template form; other front matter keys are edited in the source view and kept by form saves. */
export const PI_SUBAGENT_TEMPLATE_GROUPS: FieldGroup[] = [
  {
    id: 'identity',
    fields: [
      { kind: 'text', path: ['display_name'], placeholder: 'Security Auditor' },
      { kind: 'longtext', path: ['description'] },
      { kind: 'enum', path: ['color'], options: ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'] },
      { kind: 'switch', path: ['enabled'], default: true },
    ],
  },
  {
    id: 'run',
    fields: [
      { kind: 'model', path: ['model'], format: 'string' },
      { kind: 'enum', path: ['thinking'], options: THINKING_LEVELS },
      { kind: 'text', path: ['tools'], placeholder: 'read, grep, find, ls' },
      { kind: 'integer', path: ['max_turns'], min: 0, max: 10000 },
      { kind: 'enum', path: ['prompt_mode'], options: ['replace', 'append'], default: 'replace' },
      { kind: 'bool', path: ['run_in_background'] },
      { kind: 'enum', path: ['isolation'], options: ['worktree', 'off'] },
    ],
  },
];

/** What a new template's source view starts from. */
export const PI_SUBAGENT_TEMPLATE_SKELETON = '---\ndescription: \ntools: read, grep, find, ls\n---\n\n';

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

// --- The list ------------------------------------------------------------------

export type PiSubagentTemplatesApi = Pick<
  V2ApiClient,
  'listPiSubagentTemplates' | 'getPiSubagentTemplate' | 'updatePiSubagentTemplate' | 'deletePiSubagentTemplate' | 'setPiBuiltInSubagent'
>;

export type PiSubagentTemplatesState = {
  list?: PiSubagentTemplateList;
  loadError?: string;
  /** The backend predates template management (404). */
  unsupported: boolean;
  /** The row whose change is on its way. */
  busy?: string;
};

export class PiSubagentTemplates {
  readonly state: Store<PiSubagentTemplatesState> = createStore<PiSubagentTemplatesState>({ unsupported: false });

  constructor(private readonly api: () => PiSubagentTemplatesApi | null, private readonly notify: Notify) {}

  async load(): Promise<void> {
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const list = await this.client().listPiSubagentTemplates();
      this.state.set((state) => ({ ...state, list }));
    } catch (error) {
      if (error instanceof ConnectionError && error.httpStatus === 404) this.state.set((state) => ({ ...state, unsupported: true }));
      else this.state.set((state) => ({ ...state, loadError: errorText(error, t('piPlugins.readFailed')) }));
    }
  }

  setBuiltIn(name: string, enabled: boolean): Promise<void> {
    return this.run(`builtin:${name}`, async (api) => {
      const list = await api.setPiBuiltInSubagent(name, enabled);
      this.state.set((state) => ({ ...state, list }));
    });
  }

  /** Writes `enabled: false`, or removes the key (enabled is the default). */
  setEnabled(template: PiSubagentTemplateSummary, enabled: boolean): Promise<void> {
    return this.run(template.file, async (api) => {
      const doc = await api.getPiSubagentTemplate(template.file);
      await api.updatePiSubagentTemplate(template.file, doc.revision, { frontMatter: { enabled: enabled ? null : false }, body: doc.body });
      await this.load();
    });
  }

  remove(file: string): Promise<void> {
    return this.run(file, async (api) => {
      await api.deletePiSubagentTemplate(file);
      this.notify({ status: 'success', title: t('piSubagentTemplates.deleted', { name: file }) });
      await this.load();
    });
  }

  private async run(id: string, work: (api: PiSubagentTemplatesApi) => Promise<void>): Promise<void> {
    this.state.set((state) => ({ ...state, busy: id }));
    try {
      await work(this.client());
    } catch (error) {
      this.notify({ status: 'danger', title: errorText(error, t('piPlugins.saveFailed')) });
      await this.load();
    } finally {
      this.state.set((state) => ({ ...state, busy: undefined }));
    }
  }

  private client(): PiSubagentTemplatesApi {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    return api;
  }
}

// --- The editor ----------------------------------------------------------------

export type TemplateEditorMode = 'form' | 'source';

export type TemplateEditorState = {
  /** Unset while creating. */
  file?: string;
  doc?: PiSubagentTemplateDocument;
  loadError?: string;
  mode: TemplateEditorMode;
  /** The new template's file name. */
  fileName: string;
  /** The front matter the form started from, and its edits. */
  saved: SettingsObject;
  draft: SettingsObject;
  body: string;
  source: string;
  saving: boolean;
};

/** The form shows `tools` as one comma-separated line; a YAML list is joined the same way on both sides, so it only changes when edited. */
export function formFrontMatter(frontMatter: Record<string, unknown> | null | undefined): SettingsObject {
  const next: SettingsObject = { ...frontMatter };
  if (Array.isArray(next.tools)) next.tools = next.tools.map(String).join(', ');
  return next;
}

function editorFor(doc: PiSubagentTemplateDocument): Omit<TemplateEditorState, 'saving'> {
  const saved = formFrontMatter(doc.frontMatter);
  return { file: doc.file, doc, mode: doc.frontMatter ? 'form' : 'source', fileName: doc.file, saved, draft: saved, body: doc.body, source: doc.content };
}

export type PiSubagentTemplateEditorApi = Pick<V2ApiClient, 'getPiSubagentTemplate' | 'createPiSubagentTemplate' | 'updatePiSubagentTemplate'>;

/**
 * One template: a form view (front matter fields plus the system prompt) and a
 * source view (the file as text). Each view saves its own edits. A stale
 * revision takes the new one in and replays the form edits on top.
 */
export class PiSubagentTemplateEditor {
  readonly state: Store<TemplateEditorState>;

  constructor(file: string | undefined, private readonly api: () => PiSubagentTemplateEditorApi | null, private readonly notify: Notify) {
    this.state = createStore<TemplateEditorState>(file
      ? { file, mode: 'form', fileName: file, saved: {}, draft: {}, body: '', source: '', saving: false }
      : { mode: 'form', fileName: '', saved: {}, draft: {}, body: '', source: PI_SUBAGENT_TEMPLATE_SKELETON, saving: false });
  }

  async load(): Promise<void> {
    const { file } = this.state.get();
    if (!file) return;
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const api = this.api();
      if (!api) throw new Error(t('history.notConnected'));
      const doc = await api.getPiSubagentTemplate(file);
      this.state.set((state) => ({ ...state, ...editorFor(doc) }));
    } catch (error) {
      this.state.set((state) => ({ ...state, loadError: errorText(error, t('piPlugins.readFailed')) }));
    }
  }

  update(change: (state: TemplateEditorState) => TemplateEditorState): void {
    this.state.set(change);
  }

  patch(state = this.state.get()): SettingsObject {
    return mergePatch(state.saved, state.draft);
  }

  formDirty(state = this.state.get()): boolean {
    return Object.keys(this.patch(state)).length > 0 || state.body.trim() !== (state.doc?.body ?? '');
  }

  sourceDirty(state = this.state.get()): boolean {
    return state.source !== (state.doc?.content ?? PI_SUBAGENT_TEMPLATE_SKELETON);
  }

  dirty(state = this.state.get()): boolean {
    return state.mode === 'form' ? this.formDirty(state) : this.sourceDirty(state);
  }

  /** Either view holds unsaved edits (what leaving the editor would lose). */
  unsaved(state = this.state.get()): boolean {
    return this.formDirty(state) || this.sourceDirty(state);
  }

  fileNameValid(state = this.state.get()): boolean {
    return Boolean(state.file) || PI_SUBAGENT_TEMPLATE_FILE.test(state.fileName);
  }

  canSave(state = this.state.get()): boolean {
    const ready = state.file ? Boolean(state.doc) : true;
    return ready && !state.saving && this.fileNameValid(state) && (state.file ? this.dirty(state) : true);
  }

  /** Saves the view shown; resolves whether the file was written. */
  async save(): Promise<boolean> {
    const state = this.state.get();
    const api = this.api();
    if (!api || !this.canSave(state)) return false;
    const patch = this.patch(state);
    const input: PiSubagentTemplateInput = state.mode === 'form'
      ? { frontMatter: state.file ? patch : state.draft, body: state.body }
      : { content: state.source };
    this.state.set((current) => ({ ...current, saving: true }));
    try {
      const doc = state.file && state.doc
        ? await api.updatePiSubagentTemplate(state.file, state.doc.revision, input)
        : await api.createPiSubagentTemplate(state.fileName, input);
      this.state.set((current) => ({ ...current, ...editorFor(doc), mode: state.mode }));
      this.notify({ status: 'success', title: t('piSubagentTemplates.saved', { name: doc.file }) });
      return true;
    } catch (error) {
      if (!isConflictError(error) || !state.file) {
        this.notify({ status: 'danger', title: errorText(error, t('piPlugins.saveFailed')) });
        return false;
      }
      // Changed elsewhere: take the new revision in and replay the edits on top for review.
      try {
        const latest = await api.getPiSubagentTemplate(state.file);
        const saved = formFrontMatter(latest.frontMatter);
        this.state.set((current) => ({ ...current, doc: latest, saved, draft: latest.frontMatter ? applyMergePatch(saved, patch) : current.draft }));
        this.notify({ status: 'warning', title: t('piPlugins.conflict') });
      } catch (reloadError) {
        this.notify({ status: 'danger', title: errorText(reloadError, t('piPlugins.readFailed')) });
      }
      return false;
    } finally {
      this.state.set((current) => ({ ...current, saving: false }));
    }
  }
}
