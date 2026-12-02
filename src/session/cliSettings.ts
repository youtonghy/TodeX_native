import { isConflictError } from '@todex/protocol/connectionError';
import type {
  CliInstructionsDocument,
  CliOperationAction,
  CliSettingsDocument,
  CliSettingsProvider,
  CliUpgradeOperation,
  CliVersionInfo,
  InstructionPreset,
  InstructionPresetSync,
  ManagedCliProvider,
  V2ApiClient,
} from '@todex/protocol/v2';
import { t, type MessageKey } from '../i18n';
import { createStore, type Store } from './store';

/*
 * The CLI manager's logic, ported from the desktop: the settings form schema
 * and merge-patch helpers (`lib/cliSettings.ts`), the CLI list with its
 * install / upgrade operations (`screens/CliManagerPanel.tsx`), saving the
 * settings file (`components/cli/CliSettingsEditor.tsx`) and the global
 * instruction file with its presets (`components/cli/CliInstructionsTab.tsx`).
 * The form edits a draft copy of the settings object; saving sends only the
 * difference as an RFC 7386 merge patch, so keys the form does not know
 * (hooks, plugins, MCP servers…) are never touched.
 */

export type SettingsObject = Record<string, unknown>;

/** A JSON scalar a select can choose. */
export type OptionValue = string | number | boolean;

/**
 * The form's field kinds (the desktop's `FieldSpec`). `switch`, `limit`,
 * `secret`, `model` and `rules`, and the `default` of `enum` / `integer`, are
 * used by the plugin pages and the subagent template form.
 */
export type FieldSpec =
  /** true / false / unset, as a three-way select. */
  | { kind: 'bool'; path: string[] }
  /** A switch over a key whose unset value is `default`; toggling writes it. */
  | { kind: 'switch'; path: string[]; default: boolean }
  /**
   * Option labels are `<prefix>.option.<id>.<value>`. With `default`, the
   * unset choice is labelled with the option it falls back to.
   */
  | { kind: 'enum'; path: string[]; options: OptionValue[]; default?: OptionValue }
  /** Free text; an empty input removes the key. */
  | { kind: 'text'; path: string[]; placeholder?: string }
  /** Multi-line free text; an empty input removes the key. */
  | { kind: 'longtext'; path: string[]; placeholder?: string }
  | { kind: 'integer'; path: string[]; min: number; max: number; default?: number }
  /** An integer, unset (`default`) or `null`, labelled `<prefix>.option.<id>.null`. */
  | { kind: 'limit'; path: string[]; min: number; max: number; default: number }
  /**
   * A credential: masked, never shown back. A stored literal arrives as
   * `secretPlaceholder` and is kept unless replaced or cleared.
   */
  | { kind: 'secret'; path: string[]; secretPlaceholder: string }
  /**
   * A model from the Pi models the user enabled: `provider/model-id` text, or
   * `{ provider, modelId }`. `extra` options (such as `"default"`) are
   * labelled `<prefix>.option.<id>.<value>`.
   */
  | { kind: 'model'; path: string[]; format: 'string' | 'object'; extra?: string[] }
  /**
   * An ordered `pattern -> action` map where the last match wins; actions are
   * strings or `{ action, reason }`, the latter only for `reasonAction` when
   * set (switching such a rule to another action drops its reason). Saved
   * whole so the order is kept.
   */
  | { kind: 'rules'; path: string[]; actions: string[]; reasonAction?: string; placeholder?: string }
  /** A string array, edited one entry per line. */
  | { kind: 'lines'; path: string[]; placeholder?: string }
  /** Keys whose only value is the string `"disable"`. */
  | { kind: 'disable'; path: string[] }
  /** Default (unset), hidden (empty string) or custom text. */
  | { kind: 'attribution'; path: string[] };

export type FieldGroup = { id: string; fields: FieldSpec[] };

/** What the settings page shows for one CLI. */
export type CliSettingsSchema = {
  provider: CliSettingsProvider;
  name: string;
  /** i18n prefix of `group.*`, `field.*`, `hint.*` and `option.*` keys. */
  keyPrefix: string;
  groups: FieldGroup[];
  /** String map edited as environment variables; none hides that section. */
  envPath?: string[];
  hints: { scope: MessageKey; moreInRaw: MessageKey; env?: MessageKey };
};

export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'];

export const CLAUDE_SETTINGS: CliSettingsSchema = {
  provider: 'claude-code',
  name: 'Claude Code',
  keyPrefix: 'cliSettings',
  envPath: ['env'],
  hints: { scope: 'cliSettings.scopeHint', moreInRaw: 'cliSettings.moreInRaw', env: 'cliSettings.envHint' },
  groups: [
    {
      id: 'responses',
      fields: [
        { kind: 'bool', path: ['alwaysThinkingEnabled'] },
        { kind: 'bool', path: ['fastMode'] },
        { kind: 'text', path: ['language'], placeholder: 'chinese' },
        { kind: 'text', path: ['outputStyle'], placeholder: 'Explanatory' },
      ],
    },
    {
      id: 'permissions',
      fields: [
        { kind: 'enum', path: ['permissions', 'defaultMode'], options: PERMISSION_MODES },
        { kind: 'lines', path: ['permissions', 'allow'], placeholder: 'Bash(npm run test:*)' },
        { kind: 'lines', path: ['permissions', 'ask'], placeholder: 'Bash(git push:*)' },
        { kind: 'lines', path: ['permissions', 'deny'], placeholder: 'Read(./.env)' },
        { kind: 'lines', path: ['permissions', 'additionalDirectories'], placeholder: '../docs/' },
        { kind: 'disable', path: ['disableAutoMode'] },
        { kind: 'disable', path: ['permissions', 'disableBypassPermissionsMode'] },
      ],
    },
    {
      id: 'context',
      fields: [
        { kind: 'bool', path: ['autoCompactEnabled'] },
        { kind: 'bool', path: ['autoMemoryEnabled'] },
        { kind: 'bool', path: ['fileCheckpointingEnabled'] },
        { kind: 'integer', path: ['cleanupPeriodDays'], min: 1, max: 3650 },
      ],
    },
    {
      id: 'git',
      fields: [
        { kind: 'attribution', path: ['attribution', 'commit'] },
        { kind: 'attribution', path: ['attribution', 'pr'] },
        { kind: 'bool', path: ['includeGitInstructions'] },
        { kind: 'enum', path: ['worktree', 'baseRef'], options: ['fresh', 'head'] },
      ],
    },
    {
      id: 'interface',
      fields: [
        { kind: 'enum', path: ['theme'], options: ['auto', 'dark', 'light', 'dark-daltonized', 'light-daltonized', 'dark-ansi', 'light-ansi'] },
        { kind: 'enum', path: ['editorMode'], options: ['normal', 'vim'] },
        { kind: 'enum', path: ['viewMode'], options: ['default', 'verbose', 'focus'] },
        { kind: 'enum', path: ['tui'], options: ['default', 'fullscreen'] },
        { kind: 'enum', path: ['timeFormat'], options: ['auto', '12-hour', '24-hour', '24-hour-utc'] },
        { kind: 'bool', path: ['showTurnDuration'] },
        { kind: 'bool', path: ['spinnerTipsEnabled'] },
        { kind: 'bool', path: ['prefersReducedMotion'] },
      ],
    },
    {
      id: 'advanced',
      fields: [
        { kind: 'enum', path: ['autoUpdatesChannel'], options: ['latest', 'stable'] },
        { kind: 'bool', path: ['sandbox', 'enabled'] },
      ],
    },
  ],
};

// Codex CLI `config.toml` keys as of codex-cli 0.162 (config.schema.json).
// `approval_policy = "untrusted"` is a hard error there, so it is not offered.
const CODEX_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export const CODEX_SETTINGS: CliSettingsSchema = {
  provider: 'codex',
  name: 'Codex',
  keyPrefix: 'cliSettings.codex',
  envPath: ['shell_environment_policy', 'set'],
  hints: { scope: 'cliSettings.codex.scopeHint', moreInRaw: 'cliSettings.codex.moreInRaw', env: 'cliSettings.codex.envHint' },
  groups: [
    {
      id: 'model',
      fields: [
        { kind: 'text', path: ['model'], placeholder: 'gpt-5.5' },
        { kind: 'enum', path: ['model_reasoning_effort'], options: CODEX_EFFORTS },
        { kind: 'enum', path: ['plan_mode_reasoning_effort'], options: CODEX_EFFORTS },
        { kind: 'enum', path: ['model_reasoning_summary'], options: ['auto', 'concise', 'detailed', 'none'] },
        { kind: 'enum', path: ['model_verbosity'], options: ['low', 'medium', 'high'] },
        { kind: 'enum', path: ['service_tier'], options: ['default', 'fast', 'flex'] },
        { kind: 'text', path: ['review_model'] },
      ],
    },
    {
      id: 'permissions',
      fields: [
        { kind: 'enum', path: ['approval_policy'], options: ['on-request', 'never'] },
        { kind: 'enum', path: ['approvals_reviewer'], options: ['user', 'auto_review'] },
        { kind: 'enum', path: ['sandbox_mode'], options: ['read-only', 'workspace-write', 'danger-full-access'] },
        { kind: 'bool', path: ['sandbox_workspace_write', 'network_access'] },
        { kind: 'lines', path: ['sandbox_workspace_write', 'writable_roots'], placeholder: '/home/me/.cache' },
        { kind: 'bool', path: ['sandbox_workspace_write', 'exclude_slash_tmp'] },
        { kind: 'bool', path: ['sandbox_workspace_write', 'exclude_tmpdir_env_var'] },
      ],
    },
    {
      id: 'tools',
      fields: [
        { kind: 'enum', path: ['web_search'], options: ['disabled', 'cached', 'indexed', 'live'] },
        { kind: 'bool', path: ['features', 'memories'] },
        { kind: 'bool', path: ['features', 'multi_agent'] },
        { kind: 'bool', path: ['features', 'shell_snapshot'] },
        { kind: 'bool', path: ['features', 'prevent_idle_sleep'] },
        { kind: 'enum', path: ['shell_environment_policy', 'inherit'], options: ['all', 'core', 'none'] },
      ],
    },
    {
      id: 'instructions',
      fields: [
        { kind: 'longtext', path: ['developer_instructions'] },
        { kind: 'integer', path: ['project_doc_max_bytes'], min: 0, max: 10_485_760 },
        { kind: 'lines', path: ['project_doc_fallback_filenames'], placeholder: 'CLAUDE.md' },
        { kind: 'enum', path: ['history', 'persistence'], options: ['save-all', 'none'] },
        { kind: 'integer', path: ['history', 'max_bytes'], min: 0, max: 1_073_741_824 },
      ],
    },
    {
      id: 'interface',
      fields: [
        { kind: 'text', path: ['tui', 'theme'], placeholder: 'catppuccin-mocha' },
        { kind: 'enum', path: ['tui', 'alternate_screen'], options: ['auto', 'always', 'never'] },
        { kind: 'bool', path: ['tui', 'notifications'] },
        { kind: 'enum', path: ['tui', 'notification_condition'], options: ['unfocused', 'always'] },
        { kind: 'bool', path: ['tui', 'animations'] },
        { kind: 'bool', path: ['tui', 'show_tooltips'] },
        { kind: 'bool', path: ['tui', 'vim_mode_default'] },
        { kind: 'bool', path: ['hide_agent_reasoning'] },
        { kind: 'bool', path: ['show_raw_agent_reasoning'] },
        { kind: 'enum', path: ['file_opener'], options: ['vscode', 'vscode-insiders', 'windsurf', 'cursor', 'none'] },
      ],
    },
    {
      id: 'advanced',
      fields: [
        { kind: 'bool', path: ['check_for_update_on_startup'] },
        { kind: 'enum', path: ['cli_auth_credentials_store'], options: ['file', 'keyring', 'auto', 'ephemeral'] },
        { kind: 'bool', path: ['analytics', 'enabled'] },
        { kind: 'bool', path: ['feedback', 'enabled'] },
      ],
    },
  ],
};

// Pi `settings.json` keys as of Pi 1.1 (docs/settings.md). Pi rewrites the
// file itself when settings change in its /settings panel.
export const PI_SETTINGS: CliSettingsSchema = {
  provider: 'pi',
  name: 'Pi',
  keyPrefix: 'cliSettings.pi',
  hints: { scope: 'cliSettings.pi.scopeHint', moreInRaw: 'cliSettings.pi.moreInRaw' },
  groups: [
    {
      id: 'model',
      fields: [
        { kind: 'text', path: ['defaultProvider'], placeholder: 'anthropic' },
        { kind: 'text', path: ['defaultModel'], placeholder: 'claude-opus-4-5' },
        { kind: 'enum', path: ['defaultThinkingLevel'], options: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
        { kind: 'lines', path: ['enabledModels'], placeholder: 'anthropic/*' },
        { kind: 'bool', path: ['hideThinkingBlock'] },
        { kind: 'enum', path: ['cacheWarming'], options: ['off', 'streaming', 'idle'] },
      ],
    },
    {
      id: 'interaction',
      fields: [
        { kind: 'enum', path: ['steeringMode'], options: ['one-at-a-time', 'all'] },
        { kind: 'enum', path: ['followUpMode'], options: ['one-at-a-time', 'all'] },
        { kind: 'enum', path: ['doubleEscapeAction'], options: ['tree', 'fork', 'none'] },
        { kind: 'enum', path: ['defaultProjectTrust'], options: ['ask', 'always', 'never'] },
        { kind: 'lines', path: ['defaultTools'], placeholder: 'read' },
        { kind: 'bool', path: ['enableSkillCommands'] },
      ],
    },
    {
      id: 'context',
      fields: [
        { kind: 'bool', path: ['compaction', 'enabled'] },
        { kind: 'integer', path: ['compaction', 'reserveTokens'], min: 0, max: 1_000_000 },
        { kind: 'integer', path: ['compaction', 'keepRecentTokens'], min: 0, max: 1_000_000 },
        { kind: 'text', path: ['sessionDir'], placeholder: '~/.pi/agent/sessions' },
      ],
    },
    {
      id: 'interface',
      fields: [
        { kind: 'enum', path: ['theme'], options: ['system', 'dark', 'light'] },
        { kind: 'enum', path: ['quietStartup'], options: [false, 'header', true] },
        { kind: 'enum', path: ['tuiMode'], options: ['fullscreen', 'regular'] },
        { kind: 'integer', path: ['editorPaddingX'], min: 0, max: 3 },
        { kind: 'integer', path: ['autocompleteMaxVisible'], min: 3, max: 20 },
        { kind: 'enum', path: ['markdown', 'mermaid'], options: ['streaming', 'final', 'off'] },
        { kind: 'bool', path: ['terminal', 'showImages'] },
        { kind: 'bool', path: ['images', 'autoResize'] },
        { kind: 'bool', path: ['images', 'blockImages'] },
        { kind: 'bool', path: ['collapseChangelog'] },
      ],
    },
    {
      id: 'network',
      fields: [
        { kind: 'enum', path: ['transport'], options: ['auto', 'sse', 'websocket', 'websocket-cached'] },
        { kind: 'text', path: ['httpProxy'], placeholder: 'http://127.0.0.1:7890' },
        { kind: 'bool', path: ['retry', 'enabled'] },
        { kind: 'integer', path: ['retry', 'maxRetries'], min: 0, max: 100 },
        { kind: 'text', path: ['shellPath'], placeholder: '/bin/bash' },
        { kind: 'text', path: ['shellCommandPrefix'], placeholder: 'shopt -s expand_aliases' },
      ],
    },
    {
      id: 'privacy',
      fields: [
        { kind: 'bool', path: ['enableInstallTelemetry'] },
        { kind: 'bool', path: ['enableAnalytics'] },
      ],
    },
  ],
};

// DeepSeek Harness's acp profile patch is a YAML list of rows whose configs
// dsh replaces wholesale, so it has no generic form: plugins and their known
// settings live in its Plugins section (`session/dshPlugins.ts`).
export const DSH_SETTINGS: CliSettingsSchema = {
  provider: 'deepseek-harness',
  name: 'DeepSeek Harness',
  keyPrefix: 'cliSettings.dsh',
  hints: { scope: 'cliSettings.dsh.scopeHint', moreInRaw: 'cliSettings.dsh.scopeHint' },
  groups: [],
};

export const CLI_SETTINGS: Record<CliSettingsProvider, CliSettingsSchema> = {
  'claude-code': CLAUDE_SETTINGS,
  codex: CODEX_SETTINGS,
  pi: PI_SETTINGS,
  'deepseek-harness': DSH_SETTINGS,
};

export function hasCliSettings(provider: string): provider is CliSettingsProvider {
  return provider in CLI_SETTINGS;
}

export const cliDisplayName = (provider: string) => (hasCliSettings(provider) ? CLI_SETTINGS[provider].name : provider);

/** Select option id for a value (the JSON text, so `true` and `"true"` differ). */
export function optionId(value: unknown): string {
  return JSON.stringify(value);
}

/** Stable id for a field path, also its i18n key suffix. */
export function fieldId(path: string[]): string {
  return path.join('.');
}

function isObject(value: unknown): value is SettingsObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asObject(value: unknown): SettingsObject {
  return isObject(value) ? value : {};
}

export function getAt(settings: SettingsObject, path: string[]): unknown {
  let current: unknown = settings;
  for (const key of path) {
    if (!isObject(current)) return undefined;
    current = current[key];
  }
  return current;
}

/**
 * A copy of `settings` with `path` set to `value`; `undefined` removes the
 * key, and parent objects left empty by the removal go with it.
 */
export function setAt(settings: SettingsObject, path: string[], value: unknown): SettingsObject {
  const [key, ...rest] = path;
  if (key === undefined) return settings;
  const next = { ...settings };
  if (rest.length === 0) {
    if (value === undefined) delete next[key];
    else next[key] = value;
    return next;
  }
  const updated = setAt(asObject(next[key]), rest, value);
  if (Object.keys(updated).length === 0 && value === undefined) delete next[key];
  else next[key] = updated;
  return next;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The RFC 7386 merge patch that turns `before` into `after`. */
export function mergePatch(before: SettingsObject, after: SettingsObject): SettingsObject {
  const patch: SettingsObject = {};
  for (const key of Object.keys(before)) {
    if (!(key in after)) patch[key] = null;
  }
  for (const [key, value] of Object.entries(after)) {
    const previous = before[key];
    if (isObject(previous) && isObject(value)) {
      const nested = mergePatch(previous, value);
      if (Object.keys(nested).length > 0) patch[key] = nested;
    } else if (!sameJson(previous, value)) {
      patch[key] = value;
    }
  }
  return patch;
}

/** Applies a merge patch, as the backend does. */
export function applyMergePatch(target: SettingsObject, patch: SettingsObject): SettingsObject {
  const next = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else if (isObject(value)) next[key] = applyMergePatch(asObject(next[key]), value);
    else next[key] = value;
  }
  return next;
}

export type EnvRow = { name: string; value: string };

/** The env map at `path` as editable rows; non-string values are shown as JSON. */
export function envRows(settings: SettingsObject, path: string[]): EnvRow[] {
  const env = getAt(settings, path);
  if (!isObject(env)) return [];
  return Object.entries(env).map(([name, value]) => ({ name, value: typeof value === 'string' ? value : JSON.stringify(value) }));
}

/** Rows back into an env map; blank names are dropped, later duplicates win. `undefined` when empty. */
export function envFromRows(rows: readonly EnvRow[]): SettingsObject | undefined {
  const env: SettingsObject = {};
  for (const row of rows) {
    const name = row.name.trim();
    if (name) env[name] = row.value;
  }
  return Object.keys(env).length > 0 ? env : undefined;
}

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** A message for a toast; the session never puts secrets in one. */
export type SettingsNotice = { status: 'success' | 'warning' | 'danger'; title: string };
export type Notify = (notice: SettingsNotice) => void;

export type CliSettingsSave =
  | { kind: 'saved'; doc: CliSettingsDocument }
  /** Someone else wrote the file: the latest document, and the form edits replayed on top of it. */
  | { kind: 'conflict'; doc: CliSettingsDocument; draft: SettingsObject | undefined };

/**
 * Writes the form's merge patch. On a stale revision (409) it reloads the file
 * and replays the edits on top, so nothing is lost or silently overwritten;
 * the user reviews and saves again. Other failures throw.
 */
export async function saveCliSettings(
  api: Pick<V2ApiClient, 'patchCliSettings' | 'getCliSettings'>,
  provider: CliSettingsProvider,
  doc: CliSettingsDocument,
  patch: SettingsObject,
): Promise<CliSettingsSave> {
  try {
    return { kind: 'saved', doc: await api.patchCliSettings(provider, doc.revision, patch) };
  } catch (error) {
    if (!isConflictError(error)) throw error;
    const latest = await api.getCliSettings(provider);
    return { kind: 'conflict', doc: latest, draft: latest.settings ? applyMergePatch(latest.settings, patch) : undefined };
  }
}

// --- CLI list, install and upgrade -------------------------------------------

export type CliApi = Pick<V2ApiClient, 'listCliVersions' | 'installCli' | 'upgradeCli' | 'getCliUpgrade'>;

export type CliListState = {
  clis: CliVersionInfo[];
  checkedAt?: string;
  /** The latest operation per CLI: several CLIs can install or upgrade at once. */
  operations: Partial<Record<string, CliUpgradeOperation>>;
  loading: boolean;
  /** CLIs whose install or upgrade request is on its way. */
  submitting: string[];
  /** Why the list could not be read. */
  error?: string;
};

/** Installed and updated with the container image: no upgrade or install here. */
export const isImageManaged = (cli: CliVersionInfo) => cli.managedBy === 'image';

/** Only an available update, or an unknown latest version, offers the upgrade. */
export function canUpgrade(cli: CliVersionInfo): boolean {
  return cli.kind === 'managed' && cli.upgradeSupported && !isImageManaged(cli) && (cli.status === 'updateAvailable' || cli.status === 'unknown');
}

export function canInstall(cli: CliVersionInfo): boolean {
  return cli.kind === 'managed' && cli.installSupported === true && !isImageManaged(cli);
}

const INSTALL_UNAVAILABLE_KEYS: Record<string, MessageKey> = {
  unsupportedPlatform: 'cli.installUnavailable.unsupportedPlatform',
  authDisabled: 'cli.installUnavailable.authDisabled',
  npmMissing: 'cli.installUnavailable.npmMissing',
  nodeMissing: 'cli.installUnavailable.nodeMissing',
};

/**
 * Why a missing managed CLI cannot be installed, or `undefined` when it can
 * (the desktop's `lib/cliSettings.ts` `installUnavailableKey`). Older
 * backends send no reason, so they get a generic message.
 */
export function installUnavailableKey(cli: CliVersionInfo): MessageKey | undefined {
  if (cli.kind !== 'managed' || cli.installed || cli.installSupported || isImageManaged(cli)) return undefined;
  const reason = cli.installUnavailableReason;
  return (reason && INSTALL_UNAVAILABLE_KEYS[reason]) || 'cli.installUnavailable.unknown';
}

export const POLL_MS = 1200;
export const POLL_FAILED_MS = 2500;

export type Timers = {
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const defaultTimers: Timers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * One backend's CLIs (the desktop's `CliManagerPanel`): the version list,
 * installs and upgrades, and one timer polling every running operation every
 * `POLL_MS`. A finished operation is reported once and refreshes the list.
 */
export class CliManager {
  readonly state: Store<CliListState> = createStore<CliListState>({ clis: [], operations: {}, loading: true, submitting: [] });
  private generation = 0;
  private disposed = false;
  private pollTimer: unknown = null;
  /** Poll failures are reported once per operation. */
  private readonly reportedPollErrors = new Set<string>();

  constructor(
    private readonly api: () => CliApi | null,
    private readonly notify: Notify,
    private readonly timers: Timers = defaultTimers,
  ) {}

  /** `force` re-queries every CLI's latest release instead of the backend's cache. */
  async refresh({ quiet = false, force = false } = {}): Promise<void> {
    const generation = ++this.generation;
    const api = this.api();
    if (!api) {
      this.patch({ loading: false, error: t('history.notConnected') });
      return;
    }
    if (!quiet) this.patch({ loading: true, error: undefined });
    try {
      const response = await api.listCliVersions({ refresh: force });
      if (generation !== this.generation || this.disposed) return;
      // Older backends report only one running operation.
      const active = response.activeOperations ?? (response.activeOperation ? [response.activeOperation] : []);
      this.state.set((state) => ({
        ...state,
        clis: response.clis,
        checkedAt: response.checkedAt,
        loading: false,
        error: undefined,
        // A running operation the list no longer reports has just finished;
        // keep it until its own poll reports the outcome. A list read before
        // an operation finished must not turn it back to running.
        operations: {
          ...state.operations,
          ...Object.fromEntries(active
            .filter((item) => state.operations[item.provider]?.id !== item.id || state.operations[item.provider]?.status === 'running')
            .map((item) => [item.provider, item])),
        },
      }));
      this.schedulePoll(POLL_MS);
    } catch (error) {
      if (generation !== this.generation || this.disposed) return;
      if (quiet) this.patch({ loading: false });
      else this.patch({ loading: false, clis: [], error: errorText(error, t('cli.readFailed')) });
    }
  }

  isBusy(provider: string): boolean {
    const { operations, submitting } = this.state.get();
    return operations[provider]?.status === 'running' || submitting.includes(provider);
  }

  /** Installed CLIs with a known newer release that "update all" upgrades. */
  updatable(): CliVersionInfo[] {
    return this.state.get().clis.filter((cli) => cli.status !== 'notInstalled' && cli.kind === 'managed' && cli.upgradeSupported
      && !isImageManaged(cli) && cli.status === 'updateAvailable' && !this.isBusy(cli.id));
  }

  async start(provider: ManagedCliProvider, action: CliOperationAction): Promise<void> {
    const api = this.api();
    if (!api || this.isBusy(provider)) return;
    const generation = this.generation;
    this.state.set((state) => ({ ...state, submitting: [...state.submitting, provider] }));
    try {
      const operation = action === 'install' ? await api.installCli(provider) : await api.upgradeCli(provider);
      if (this.disposed) return;
      this.state.set((state) => ({ ...state, operations: { ...state.operations, [provider]: operation } }));
      this.schedulePoll(POLL_MS);
    } catch (error) {
      if (this.disposed || generation !== this.generation) return;
      const fallback = action === 'install' ? t('cli.installStartFailed') : t('cli.upgradeStartFailed');
      this.notify({ status: 'danger', title: t('cli.namedError', { name: this.nameOf(provider), error: errorText(error, fallback) }) });
    } finally {
      if (!this.disposed) this.state.set((state) => ({ ...state, submitting: state.submitting.filter((item) => item !== provider) }));
    }
  }

  updateAll(): void {
    for (const cli of this.updatable()) if (cli.kind === 'managed') void this.start(cli.id, 'upgrade');
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    if (this.pollTimer !== null) this.timers.clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  private running(): CliUpgradeOperation[] {
    return Object.values(this.state.get().operations).filter((item): item is CliUpgradeOperation => item?.status === 'running');
  }

  private schedulePoll(ms: number): void {
    if (this.disposed || this.pollTimer !== null || !this.running().length) return;
    this.pollTimer = this.timers.setTimeout(() => {
      this.pollTimer = null;
      void this.poll();
    }, ms);
  }

  private async poll(): Promise<void> {
    const api = this.api();
    const running = this.running();
    if (this.disposed || !api || !running.length) return;
    const results = await Promise.allSettled(running.map((item) => api.getCliUpgrade(item.id)));
    if (this.disposed) return;
    const updates: CliUpgradeOperation[] = [];
    let failedRead = false;
    results.forEach((result, index) => {
      const item = running[index];
      if (!item) return;
      if (result.status === 'rejected') {
        failedRead = true;
        if (!this.reportedPollErrors.has(item.id)) {
          this.reportedPollErrors.add(item.id);
          this.notify({ status: 'danger', title: t('cli.namedError', { name: this.nameOf(item.provider), error: errorText(result.reason, t('cli.progressReadFailed')) }) });
        }
        return;
      }
      this.reportedPollErrors.delete(item.id);
      updates.push(result.value);
    });
    const finished = updates.filter((next) => next.status !== 'running');
    for (const next of finished) {
      const name = this.nameOf(next.provider);
      const installing = next.action === 'install';
      if (next.status === 'succeeded') {
        this.notify({
          status: 'success',
          title: next.currentVersion
            ? t(installing ? 'cli.installedNamedVersion' : 'cli.upgradedNamedVersion', { name, version: next.currentVersion })
            : t(installing ? 'cli.installedNamed' : 'cli.upgradedNamed', { name }),
        });
      } else {
        this.notify({ status: 'danger', title: t('cli.namedError', { name, error: next.error || t(installing ? 'cli.installFailed' : 'cli.upgradeFailed') }) });
      }
    }
    if (updates.length) {
      this.state.set((state) => ({ ...state, operations: { ...state.operations, ...Object.fromEntries(updates.map((next) => [next.provider, next])) } }));
    }
    if (finished.length) void this.refresh({ quiet: true });
    this.schedulePoll(failedRead ? POLL_FAILED_MS : POLL_MS);
  }

  private nameOf(provider: string): string {
    return this.state.get().clis.find((cli) => cli.id === provider)?.name ?? provider;
  }

  private patch(patch: Partial<CliListState>): void {
    this.state.set((state) => ({ ...state, ...patch }));
  }
}

// --- Global instructions and presets -----------------------------------------

export type InstructionsApi = Pick<
  V2ApiClient,
  'getCliInstructions' | 'writeCliInstructions' | 'setCliInstructionsSource' | 'listInstructionPresets' | 'createInstructionPreset' | 'updateInstructionPreset'
>;

export type CliInstructionsState = {
  doc?: CliInstructionsDocument;
  presets: InstructionPreset[];
  loadError?: string;
  draft: string;
  busy: boolean;
  /** A preset waiting for the user to confirm it may overwrite the file. */
  pendingPreset?: string;
};

/** What a preset edit did to the files that follow it. */
export function presetSyncNotices(name: string, sync: readonly InstructionPresetSync[]): SettingsNotice[] {
  const notices: SettingsNotice[] = [{ status: 'success', title: t('cliInstructions.presetSaved', { name }) }];
  const drifted = sync.filter((item) => item.status === 'drifted').map((item) => cliDisplayName(item.provider)).join(', ');
  if (drifted) notices.push({ status: 'warning', title: t('cliInstructions.syncDrifted', { names: drifted }) });
  for (const item of sync.filter((entry) => entry.status === 'failed')) {
    notices.push({ status: 'danger', title: t('cliInstructions.syncFailed', { name: cliDisplayName(item.provider), message: item.message ?? '' }) });
  }
  return notices;
}

/**
 * A CLI's global instruction file (CLAUDE.md / AGENTS.md) and the preset it
 * may follow (the desktop's `useCliInstructions`). Its own text is edited in
 * place; a followed preset is edited for every CLI following it. A stale
 * revision reloads with the draft kept, so nothing typed is lost.
 */
export class CliInstructions {
  readonly state: Store<CliInstructionsState> = createStore<CliInstructionsState>({ presets: [], draft: '', busy: false });

  constructor(
    private readonly provider: CliSettingsProvider,
    private readonly api: () => InstructionsApi | null,
    private readonly notify: Notify,
  ) {}

  /** The preset the file follows, if any. */
  preset(state = this.state.get()): InstructionPreset | undefined {
    return state.doc?.presetId ? state.presets.find((item) => item.id === state.doc?.presetId) : undefined;
  }

  /** A drifted file shows its current text; preset edits leave it alone. */
  editingPreset(state = this.state.get()): boolean {
    return Boolean(this.preset(state)) && !state.doc?.drifted;
  }

  dirty(state = this.state.get()): boolean {
    const preset = this.preset(state);
    const base = this.editingPreset(state) && preset ? preset.text : state.doc?.text ?? '';
    return Boolean(state.doc) && state.draft !== base;
  }

  canSave(state = this.state.get()): boolean {
    return Boolean(state.doc) && !state.busy && this.dirty(state) && !state.doc?.drifted;
  }

  setDraft(draft: string): void {
    this.state.set((state) => ({ ...state, draft }));
  }

  cancelPending(): void {
    this.state.set((state) => ({ ...state, pendingPreset: undefined }));
  }

  async load(): Promise<void> {
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      await this.reload();
    } catch (error) {
      this.state.set((state) => ({ ...state, loadError: errorText(error, t('cliInstructions.readFailed')) }));
    }
  }

  save(): Promise<boolean> {
    return this.run(async (api, doc) => {
      const preset = this.preset();
      const { draft } = this.state.get();
      if (this.editingPreset() && preset) {
        const { sync } = await api.updateInstructionPreset(preset.id, preset.revision, preset.name, draft);
        await this.reload();
        presetSyncNotices(preset.name, sync).forEach(this.notify);
      } else {
        const next = await api.writeCliInstructions(this.provider, doc.revision, draft);
        this.adopt(next, this.state.get().presets);
        this.notify({ status: 'success', title: t('cliInstructions.saved', { file: fileName(next.path) }) });
      }
    });
  }

  /** Follows `presetId`, or keeps the file's current text when `null`. */
  applySource(presetId: string | null): Promise<boolean> {
    return this.run(async (api, doc) => {
      const dirty = this.dirty();
      const next = await api.setCliInstructionsSource(this.provider, doc.revision, presetId);
      const list = await api.listInstructionPresets();
      // Unsaved preset edits stay in the editor as the file's own unsaved text.
      this.adopt(next, list.presets, presetId === null && dirty);
    });
  }

  /** Follows a preset, after a confirmation when that would replace text of the file's own or unsaved edits. */
  chooseSource(presetId: string | null): void {
    const state = this.state.get();
    const { doc } = state;
    if (!doc) return;
    if (presetId === null) {
      if (doc.presetId) void this.applySource(null);
      return;
    }
    if (presetId === doc.presetId && !doc.drifted) return;
    const target = state.presets.find((item) => item.id === presetId);
    const replacesOwnText = !doc.presetId && doc.text.trim() !== '' && doc.text !== target?.text;
    if (replacesOwnText || this.dirty(state) || doc.drifted) this.state.set((current) => ({ ...current, pendingPreset: presetId }));
    else void this.applySource(presetId);
  }

  /** Creates a preset from the draft and makes the file follow it. */
  saveAsPreset(name: string): Promise<boolean> {
    return this.run(async (api, doc) => {
      const created = await api.createInstructionPreset(name, this.state.get().draft);
      const next = await api.setCliInstructionsSource(this.provider, doc.revision, created.id);
      const list = await api.listInstructionPresets();
      this.adopt(next, list.presets);
      this.notify({ status: 'success', title: t('cliInstructions.presetCreated', { name: created.name }) });
    });
  }

  private adopt(doc: CliInstructionsDocument, presets: InstructionPreset[], keepDraft = false): void {
    this.state.set((state) => {
      if (keepDraft) return { ...state, doc, presets, pendingPreset: undefined };
      const followed = doc.presetId && !doc.drifted ? presets.find((item) => item.id === doc.presetId) : undefined;
      return { ...state, doc, presets, pendingPreset: undefined, draft: followed ? followed.text : doc.text };
    });
  }

  private async reload(keepDraft = false): Promise<void> {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    const [doc, list] = await Promise.all([api.getCliInstructions(this.provider), api.listInstructionPresets()]);
    this.adopt(doc, list.presets, keepDraft);
  }

  /** Runs a write and tells whether it succeeded; a conflict reloads with the draft kept. */
  private async run(work: (api: InstructionsApi, doc: CliInstructionsDocument) => Promise<void>): Promise<boolean> {
    const api = this.api();
    const { doc } = this.state.get();
    if (!api || !doc) return false;
    this.state.set((state) => ({ ...state, busy: true }));
    try {
      await work(api, doc);
      return true;
    } catch (error) {
      if (!isConflictError(error)) {
        this.notify({ status: 'danger', title: errorText(error, t('cliInstructions.saveFailed')) });
        return false;
      }
      try {
        await this.reload(true);
        this.notify({ status: 'warning', title: t('cliInstructions.conflict') });
      } catch (reloadError) {
        this.notify({ status: 'danger', title: errorText(reloadError, t('cliInstructions.readFailed')) });
      }
      return false;
    } finally {
      this.state.set((state) => ({ ...state, busy: false }));
    }
  }
}
