import { isConflictError } from '@todex/protocol/connectionError';
import {
  PI_SECRET_PLACEHOLDER,
  type PiBuiltinExtensionId,
  type PiPackage,
  type PiPackageOperation,
  type PiPluginConfigDocument,
  type PiPluginConfigId,
  type PiPluginList,
  type V2ApiClient,
} from '@todex/protocol/v2';
import { t } from '../i18n';
import {
  applyMergePatch,
  getAt,
  mergePatch,
  setAt,
  type FieldGroup,
  type Notify,
  type SettingsObject,
  type Timers,
} from './cliSettings';
import { OperationPoller } from './pluginOperations';
import { createStore, type Store } from './store';

/*
 * Pi's Plugins section, ported from the desktop's `lib/piPlugins.ts` (what
 * TodeX knows about Pi packages and the settings pages of known extensions)
 * and `components/cli/PiPluginsTab.tsx` (`usePiPlugins`: switches, install /
 * remove polled every 1.5 s, a settings page saved as a merge patch).
 */

export type PiPluginCategory = 'security' | 'tools' | 'workflow' | 'context' | 'terminal' | 'other';

/** `full`: works in TodeX; `partial`: some commands need Pi's terminal UI; `terminal`: terminal UI only. */
export type PiRpcSupport = 'full' | 'partial' | 'terminal' | 'unknown';

export type KnownPiPlugin = {
  /** i18n slug: `piPlugins.summary.<slug>`. */
  slug: string;
  category: PiPluginCategory;
  rpc: PiRpcSupport;
  config?: PiPluginConfigId;
};

export const PI_PLUGIN_CATEGORIES: PiPluginCategory[] = ['security', 'tools', 'workflow', 'context', 'terminal', 'other'];

/** Known packages by npm package name. */
const KNOWN: Record<string, KnownPiPlugin> = {
  '@gotgenes/pi-permission-system': { slug: 'permissionSystem', category: 'security', rpc: 'full', config: 'permission-system' },
  'pi-mcp-adapter': { slug: 'mcpAdapter', category: 'tools', rpc: 'full', config: 'mcp-adapter' },
  'pi-web-access': { slug: 'webAccess', category: 'tools', rpc: 'full', config: 'web-access' },
  'pi-exa': { slug: 'exa', category: 'tools', rpc: 'full', config: 'exa' },
  '@ff-labs/pi-fff': { slug: 'fff', category: 'tools', rpc: 'full', config: 'fff' },
  '@injaneity/pi-computer-use': { slug: 'computerUse', category: 'tools', rpc: 'partial' },
  'pi-agent-browser-native': { slug: 'agentBrowser', category: 'tools', rpc: 'full' },
  '@tintinweb/pi-subagents': { slug: 'subagents', category: 'workflow', rpc: 'partial', config: 'subagents' },
  '@narumitw/pi-goal': { slug: 'goal', category: 'workflow', rpc: 'full', config: 'goal' },
  '@narumitw/pi-plan-mode': { slug: 'planMode', category: 'workflow', rpc: 'full', config: 'plan-mode' },
  '@tintinweb/pi-tasks': { slug: 'tasks', category: 'workflow', rpc: 'partial', config: 'tasks' },
  'pi-agenticoding': { slug: 'agenticoding', category: 'workflow', rpc: 'partial' },
  '@plannotator/pi-extension': { slug: 'plannotator', category: 'workflow', rpc: 'partial' },
  'pi-context-prune': { slug: 'contextPrune', category: 'context', rpc: 'full', config: 'context-prune' },
  'pi-cache-optimizer': { slug: 'cacheOptimizer', category: 'context', rpc: 'full', config: 'cache-optimizer' },
  'pi-context-usage': { slug: 'contextUsage', category: 'context', rpc: 'partial' },
  'pi-cache-graph': { slug: 'cacheGraph', category: 'context', rpc: 'terminal' },
  'pi-observability': { slug: 'observability', category: 'terminal', rpc: 'terminal' },
  'pi-tool-display': { slug: 'toolDisplay', category: 'terminal', rpc: 'terminal' },
  '@tmustier/pi-usage-extension': { slug: 'usageExtension', category: 'terminal', rpc: 'terminal' },
  'better-custom': { slug: 'betterCustom', category: 'terminal', rpc: 'terminal' },
};

/** The npm name of a package: its `package.json` name, else the `npm:` spec without its version. */
export function piPackageName(pkg: PiPackage): string | undefined {
  if (pkg.name) return pkg.name;
  if (!pkg.source.startsWith('npm:')) return undefined;
  const spec = pkg.source.slice(4);
  const at = spec.lastIndexOf('@');
  return at > 0 ? spec.slice(0, at) : spec;
}

export function knownPiPlugin(pkg: PiPackage): KnownPiPlugin | undefined {
  const name = piPackageName(pkg);
  return name ? KNOWN[name] : undefined;
}

/** The known plugin a settings page belongs to (its summary slug). */
export function knownPiPluginByConfig(config: PiPluginConfigId): KnownPiPlugin | undefined {
  return Object.values(KNOWN).find((item) => item.config === config);
}

export function isPiPluginConfigId(id: string | undefined): id is PiPluginConfigId {
  return id !== undefined && id in PI_PLUGIN_PAGES;
}

/** Packages grouped by category, in the categories' order; unknown packages go to `other`. */
export function piPackagesByCategory(packages: readonly PiPackage[]): [PiPluginCategory, PiPackage[]][] {
  const byCategory = new Map<PiPluginCategory, PiPackage[]>();
  for (const pkg of packages) {
    const category = knownPiPlugin(pkg)?.category ?? 'other';
    byCategory.set(category, [...(byCategory.get(category) ?? []), pkg]);
  }
  return PI_PLUGIN_CATEGORIES.flatMap((category) => {
    const list = byCategory.get(category);
    return list ? [[category, list]] : [];
  });
}

export type PiPluginPage = {
  groups: FieldGroup[];
  /**
   * Written with every save that changes the file when stored differently:
   * cache-optimizer reads `features` only from a version 3 file, and v3
   * accepts everything v1 and v2 do.
   */
  required?: SettingsObject;
};

export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const PERMISSION_ACTIONS = ['allow', 'ask', 'deny'];
const secret = (key: string) => ({ kind: 'secret' as const, path: [key], secretPlaceholder: PI_SECRET_PLACEHOLDER });

export const PI_PLUGIN_PAGES: Record<PiPluginConfigId, PiPluginPage> = {
  'permission-system': {
    groups: [
      {
        id: 'defaults',
        fields: [
          { kind: 'switch', path: ['yoloMode'], default: false },
          { kind: 'enum', path: ['permission', '*'], options: PERMISSION_ACTIONS, default: 'ask' },
          { kind: 'integer', path: ['forwardingTimeoutMs'], min: 1, max: 86_400_000, default: 600_000 },
        ],
      },
      {
        id: 'rules',
        fields: [
          { kind: 'rules', path: ['permission', 'bash'], actions: PERMISSION_ACTIONS, reasonAction: 'deny', placeholder: 'git push *' },
          { kind: 'rules', path: ['permission', 'path_write'], actions: PERMISSION_ACTIONS, reasonAction: 'deny', placeholder: '~/.ssh/*' },
          { kind: 'rules', path: ['permission', 'external_directory'], actions: PERMISSION_ACTIONS, reasonAction: 'deny', placeholder: '~/projects/*' },
        ],
      },
      {
        id: 'logs',
        fields: [
          { kind: 'switch', path: ['permissionReviewLog'], default: true },
          { kind: 'switch', path: ['debugLog'], default: false },
        ],
      },
    ],
  },
  'mcp-adapter': {
    groups: [
      {
        id: 'behavior',
        fields: [
          { kind: 'enum', path: ['settings', 'approveTools'], options: [true, 'destructive', false], default: false },
          { kind: 'enum', path: ['settings', 'projectServers'], options: ['ask', 'allow'], default: 'ask' },
          { kind: 'enum', path: ['settings', 'toolPrefix'], options: ['server', 'short', 'none', 'mcp'], default: 'server' },
          { kind: 'integer', path: ['settings', 'idleTimeout'], min: 0, max: 1440, default: 10 },
          { kind: 'switch', path: ['settings', 'autoAuth'], default: false },
        ],
      },
    ],
  },
  'web-access': {
    groups: [
      {
        id: 'search',
        fields: [
          { kind: 'enum', path: ['provider'], options: ['auto', 'exa', 'brave', 'tavily', 'perplexity', 'gemini', 'openai', 'searxng', 'jina', 'firecrawl'], default: 'auto' },
          { kind: 'enum', path: ['workflow'], options: ['none', 'auto-summary', 'summary-review'], default: 'none' },
          { kind: 'model', path: ['summaryModel'], format: 'string' },
        ],
      },
      {
        id: 'fetch',
        fields: [
          { kind: 'enum', path: ['fetch', 'defaultMode'], options: ['readable', 'raw', 'answer'], default: 'readable' },
          { kind: 'integer', path: ['fetch', 'timeout'], min: 1, max: 600, default: 30 },
          { kind: 'lines', path: ['ssrf', 'allowRanges'], placeholder: '198.18.0.0/15' },
        ],
      },
      {
        id: 'keys',
        fields: [secret('exaApiKey'), secret('braveApiKey'), secret('tavilyApiKey'), secret('perplexityApiKey'), secret('geminiApiKey'), secret('openaiApiKey'), secret('jinaApiKey'), secret('firecrawlApiKey')],
      },
    ],
  },
  exa: {
    groups: [
      {
        id: 'features',
        fields: [
          { kind: 'switch', path: ['enabled'], default: true },
          { kind: 'switch', path: ['advancedSearchEnabled'], default: false },
          { kind: 'switch', path: ['deepSearchEnabled'], default: true },
          { kind: 'switch', path: ['mcpUseApiKey'], default: false },
        ],
      },
    ],
  },
  fff: {
    groups: [
      {
        id: 'search',
        fields: [
          { kind: 'enum', path: ['mode'], options: ['tools-and-ui', 'tools-only', 'override'], default: 'tools-and-ui' },
          { kind: 'switch', path: ['enableHomeDirScanning'], default: true },
          { kind: 'switch', path: ['warnOnHomeDirScan'], default: true },
          { kind: 'switch', path: ['followSymlinks'], default: true },
          { kind: 'switch', path: ['enableFsRootScanning'], default: false },
        ],
      },
    ],
  },
  subagents: {
    groups: [
      {
        id: 'limits',
        fields: [
          { kind: 'integer', path: ['maxConcurrent'], min: 1, max: 1024, default: 10 },
          { kind: 'integer', path: ['maxConcurrentForeground'], min: 0, max: 1024, default: 0 },
          { kind: 'integer', path: ['defaultMaxTurns'], min: 0, max: 10000, default: 0 },
          { kind: 'integer', path: ['graceTurns'], min: 1, max: 1000, default: 5 },
          { kind: 'integer', path: ['maxSubagentDepth'], min: 0, max: 16, default: 2 },
        ],
      },
      {
        id: 'behavior',
        fields: [
          { kind: 'switch', path: ['backgroundByDefault'], default: true },
          { kind: 'enum', path: ['defaultJoinMode'], options: ['smart', 'async', 'group'], default: 'smart' },
          { kind: 'switch', path: ['worktreeIsolation'], default: true },
          { kind: 'switch', path: ['scopeModels'], default: false },
          { kind: 'switch', path: ['schedulingEnabled'], default: true },
          { kind: 'switch', path: ['workflowsEnabled'], default: true },
          { kind: 'switch', path: ['reportUsage'], default: false },
          { kind: 'switch', path: ['showCost'], default: false },
        ],
      },
    ],
  },
  goal: {
    groups: [
      {
        id: 'limits',
        fields: [
          { kind: 'limit', path: ['continuationLimits', 'automaticTurns'], min: 1, max: 10000, default: 25 },
          { kind: 'limit', path: ['continuationLimits', 'noProgressTurns'], min: 1, max: 1000, default: 3 },
          { kind: 'switch', path: ['rpc', 'enabled'], default: false },
        ],
      },
    ],
  },
  'plan-mode': {
    groups: [
      {
        id: 'plan',
        fields: [
          { kind: 'enum', path: ['thinkingLevel'], options: ['inherit', ...THINKING_LEVELS], default: 'inherit' },
          { kind: 'model', path: ['defaultImplementationModel'], format: 'object' },
          { kind: 'enum', path: ['defaultImplementationThinkingLevel'], options: THINKING_LEVELS },
          { kind: 'enum', path: ['implementationPlanRetention'], options: ['clear-on-start', 'clear-after-first-run', 'keep'], default: 'clear-on-start' },
          { kind: 'text', path: ['defaultPlanExportPath'], placeholder: 'PLAN.md' },
        ],
      },
    ],
  },
  tasks: {
    groups: [
      {
        id: 'tasks',
        fields: [
          { kind: 'enum', path: ['taskScope'], options: ['memory', 'session', 'session-global', 'project'], default: 'session' },
          { kind: 'switch', path: ['autoCascade'], default: false },
          { kind: 'enum', path: ['autoClearCompleted'], options: ['never', 'on_list_complete', 'on_task_complete'], default: 'on_list_complete' },
        ],
      },
    ],
  },
  'context-prune': {
    groups: [
      {
        id: 'prune',
        fields: [
          { kind: 'switch', path: ['enabled'], default: false },
          { kind: 'enum', path: ['pruneOn'], options: ['agentic-auto', 'every-turn', 'agent-message', 'on-context-tag', 'on-demand'], default: 'agentic-auto' },
          { kind: 'enum', path: ['batchingMode'], options: ['agent-message', 'turn'], default: 'agent-message' },
          { kind: 'switch', path: ['remindUnprunedCount'], default: true },
        ],
      },
      {
        id: 'summarizer',
        fields: [
          { kind: 'model', path: ['summarizerModel'], format: 'string', extra: ['default'] },
          { kind: 'enum', path: ['summarizerThinking'], options: ['default', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh'], default: 'default' },
        ],
      },
      {
        id: 'notices',
        fields: [
          { kind: 'switch', path: ['notifySkipped'], default: true },
          { kind: 'switch', path: ['showStartupNotice'], default: true },
        ],
      },
    ],
  },
  'cache-optimizer': {
    required: { version: 3 },
    groups: [
      {
        id: 'features',
        fields: [
          { kind: 'switch', path: ['features', 'promptRewrite'], default: true },
          { kind: 'switch', path: ['features', 'skillCompression'], default: true },
          { kind: 'switch', path: ['features', 'openAICacheKey'], default: true },
          { kind: 'switch', path: ['features', 'toolOrder'], default: false },
          { kind: 'switch', path: ['features', 'virtualRewrite'], default: false },
        ],
      },
    ],
  },
};

/**
 * Models the plugin pages offer (the desktop's `piModels` in
 * `CliSettingsEditor`): the ones enabled in Pi's `settings.json` without
 * patterns, its default provider/model first.
 */
export function piModelChoices(settings: SettingsObject | null | undefined): string[] {
  if (!settings) return [];
  const enabled = getAt(settings, ['enabledModels']);
  const models = Array.isArray(enabled) ? enabled.filter((item): item is string => typeof item === 'string' && !item.includes('*')) : [];
  const provider = getAt(settings, ['defaultProvider']);
  const model = getAt(settings, ['defaultModel']);
  if (typeof provider === 'string' && typeof model === 'string') models.unshift(`${provider}/${model}`);
  return [...new Set(models)];
}

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

// --- The package list ----------------------------------------------------------

export type PiPluginsApi = Pick<V2ApiClient, 'listPiPlugins' | 'setPiPluginState' | 'startPiPackageOperation' | 'getPiPackageOperation'>;

export type PiPluginsState = { list?: PiPluginList; loadError?: string; toggling?: string };

export type PiPluginTarget = { source: string } | { builtin: PiBuiltinExtensionId };

/**
 * The packages and built-in extensions of Pi's `settings.json` (the desktop's
 * `usePiPlugins`): switches and installs / removals apply at once.
 */
export class PiPlugins {
  readonly state: Store<PiPluginsState> = createStore<PiPluginsState>({});
  readonly operation: OperationPoller<PiPackageOperation>;

  constructor(private readonly api: () => PiPluginsApi | null, private readonly notify: Notify, timers?: Timers) {
    this.operation = new OperationPoller<PiPackageOperation>({
      timers,
      read: (id) => this.client().getPiPackageOperation(id),
      onReadFailed: (operation, error) => ({ ...operation, status: 'failed', error: errorText(error, t('piPlugins.readFailed')) }),
      onFinished: async (next) => {
        const name = next.source;
        if (next.status === 'succeeded') {
          this.notify({ status: 'success', title: t(next.action === 'install' ? 'piPlugins.installed' : 'piPlugins.removed', { name }) });
        } else {
          this.notify({ status: 'danger', title: t(next.action === 'install' ? 'piPlugins.installFailed' : 'piPlugins.removeFailed', { name, message: next.error ?? '' }) });
        }
        await this.load();
      },
    });
  }

  async load(): Promise<void> {
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const list = await this.client().listPiPlugins();
      this.state.set((state) => ({ ...state, list }));
    } catch (error) {
      this.state.set((state) => ({ ...state, loadError: errorText(error, t('piPlugins.readFailed')) }));
    }
  }

  /** Switches a package or built-in extension; a stale revision reloads the list. */
  async toggle(target: PiPluginTarget, enabled: boolean): Promise<boolean> {
    const { list } = this.state.get();
    const api = this.api();
    if (!list || !api) return false;
    const id = 'source' in target ? target.source : `builtin:${target.builtin}`;
    this.state.set((state) => ({ ...state, toggling: id }));
    try {
      const next = await api.setPiPluginState(list.revision, target, enabled);
      this.state.set((state) => ({ ...state, list: next }));
      return true;
    } catch (error) {
      if (isConflictError(error)) {
        this.notify({ status: 'warning', title: t('piPlugins.conflict') });
        await this.load();
      } else {
        this.notify({ status: 'danger', title: errorText(error, t('piPlugins.saveFailed')) });
      }
      return false;
    } finally {
      this.state.set((state) => ({ ...state, toggling: undefined }));
    }
  }

  async startOperation(action: PiPackageOperation['action'], source: string): Promise<boolean> {
    try {
      this.operation.track(await this.client().startPiPackageOperation(action, source));
      return true;
    } catch (error) {
      this.notify({ status: 'danger', title: errorText(error, t('piPlugins.saveFailed')) });
      return false;
    }
  }

  dispose(): void {
    this.operation.dispose();
  }

  private client(): PiPluginsApi {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    return api;
  }
}

// --- A plugin's settings page --------------------------------------------------

/** The patch a page's draft makes, plus the rule maps it replaces whole so their order is kept. */
export function piPluginPending(page: PiPluginPage, saved: SettingsObject, draft: SettingsObject): { patch: SettingsObject; replace: string[][] } {
  let patch = mergePatch(saved, draft);
  const replace: string[][] = [];
  for (const field of page.groups.flatMap((group) => group.fields)) {
    if (field.kind !== 'rules') continue;
    const next = getAt(draft, field.path);
    if (next === undefined || JSON.stringify(next) === JSON.stringify(getAt(saved, field.path))) continue;
    patch = setAt(patch, field.path, next);
    replace.push(field.path);
  }
  return { patch, replace };
}

export type PiPluginConfigApi = Pick<V2ApiClient, 'getPiPluginConfig' | 'patchPiPluginConfig'>;

export type PluginConfigState<D> = { doc?: D; loadError?: string; draft: SettingsObject; saving: boolean };

/**
 * One known extension's configuration file (the desktop's plugin page in
 * `PiPluginsTab`). Credentials arrive as `PI_SECRET_PLACEHOLDER`; an untouched
 * one is not in the patch, and the backend ignores it anyway. A stale revision
 * reloads the file and replays the edits on top for review.
 */
export class PiPluginConfigEditor {
  readonly state: Store<PluginConfigState<PiPluginConfigDocument>> = createStore<PluginConfigState<PiPluginConfigDocument>>({ draft: {}, saving: false });
  readonly page: PiPluginPage;

  constructor(
    readonly config: PiPluginConfigId,
    private readonly api: () => PiPluginConfigApi | null,
    private readonly notify: Notify,
  ) {
    this.page = PI_PLUGIN_PAGES[config];
  }

  async load(): Promise<void> {
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const api = this.api();
      if (!api) throw new Error(t('history.notConnected'));
      const doc = await api.getPiPluginConfig(this.config);
      this.state.set((state) => ({ ...state, doc, draft: doc.settings ?? {} }));
    } catch (error) {
      this.state.set((state) => ({ ...state, loadError: errorText(error, t('piPlugins.readFailed')) }));
    }
  }

  setDraft(update: (draft: SettingsObject) => SettingsObject): void {
    this.state.set((state) => ({ ...state, draft: update(state.draft) }));
  }

  pending(state = this.state.get()): { patch: SettingsObject; replace: string[][] } {
    const saved = state.doc?.settings;
    return saved ? piPluginPending(this.page, saved, state.draft) : { patch: {}, replace: [] };
  }

  dirty(state = this.state.get()): boolean {
    return Object.keys(this.pending(state).patch).length > 0;
  }

  canSave(state = this.state.get()): boolean {
    return Boolean(state.doc?.settings) && !state.saving && this.dirty(state);
  }

  /** Saves; `title` names the plugin in the notice. Resolves whether the file was written. */
  async save(title: string): Promise<boolean> {
    const state = this.state.get();
    const api = this.api();
    const { doc, draft } = state;
    const saved = doc?.settings;
    if (!api || !doc || !saved || !this.canSave(state)) return false;
    const pending = this.pending(state);
    const required = Object.fromEntries(Object.entries(this.page.required ?? {}).filter(([name, value]) => saved[name] !== value));
    const patch = { ...pending.patch, ...required };
    this.state.set((current) => ({ ...current, saving: true }));
    try {
      const next = await api.patchPiPluginConfig(this.config, doc.revision, patch, pending.replace);
      this.state.set((current) => ({ ...current, doc: next, draft: next.settings ?? {} }));
      this.notify({ status: 'success', title: t('piPlugins.pageSaved', { name: title }) });
      return true;
    } catch (error) {
      if (!isConflictError(error)) {
        this.notify({ status: 'danger', title: errorText(error, t('piPlugins.saveFailed')) });
        return false;
      }
      // Changed elsewhere: reload and replay the edits on top for review.
      try {
        const latest = await api.getPiPluginConfig(this.config);
        const replayed = latest.settings ? applyMergePatch(latest.settings, patch) : {};
        const next = pending.replace.reduce((result, path) => setAt(result, path, getAt(draft, path)), replayed);
        this.state.set((current) => ({ ...current, doc: latest, draft: next }));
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
