import { ConnectionError, isConflictError } from '@todex/protocol/connectionError';
import {
  AGENT_PROVIDER_TRANSFER_FORMAT,
  MANAGED_PROVIDER_AGENTS,
  providerDisplayName,
  type AgentProviderBucket,
  type AgentProviderInput,
  type AgentProviderRestartResult,
  type AgentProvidersResponse,
  type AgentProviderTransfer,
  type ManagedProviderAgent,
  type V2ApiClient,
} from '@todex/protocol/v2';
import { t } from '../i18n';
import { createStore, type Store } from './store';

/*
 * Agent provider accounts (`/v2/agent-providers`), ported from the desktop:
 * the form model over each agent's native config is `lib/agentProviders.ts`
 * (with `validateModelEntry` split out of `validateModelForm` for the
 * phone's model sheet), the list and its actions
 * `screens/AgentProvidersPanel.tsx`.
 * Secrets arrive masked as `MASKED_SECRET`; a form that leaves a key alone
 * sends the mask back, and the backend keeps the stored value.
 */

export const MASKED_SECRET = '__TODEX_MASKED__';

/// Pi models.json thinking levels; OpenCode variants omit `off` — a variant
/// *is* an effort choice there, so "no thinking" is simply absent.
export const PI_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export const OPENCODE_THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/// Codex `model_reasoning_effort` values (codex-rs `ReasoningEffort`); rarer
/// or model-defined ones stay editable through JSON mode.
export const CODEX_REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;

/// DeepSeek Harness routes take pi-ai's levels, which match Pi's.
const usesPiLevels = (agent: ManagedProviderAgent) => agent === 'pi' || agent === 'deepseek-harness';

export function thinkingLevelsFor(agent: ManagedProviderAgent): readonly string[] {
  return usesPiLevels(agent) ? PI_THINKING_LEVELS : OPENCODE_THINKING_LEVELS;
}

/// Enabled levels when a model gains reasoning support without an existing
/// map: matches what Pi/OpenCode expose for an unconfigured reasoning model.
export function defaultEfforts(agent: ManagedProviderAgent): string[] {
  return usesPiLevels(agent) ? ['off', 'minimal', 'low', 'medium', 'high'] : ['low', 'medium', 'high'];
}

/// DeepSeek Harness: dsh's built-in DeepSeek route (key and endpoint only)
/// and the wire protocols its OpenAI/Anthropic-compatible routes speak.
export const DSH_DEEPSEEK_ROUTE = 'deepseek-official';
export const DSH_API_KINDS = ['openai-completions', 'openai-responses', 'anthropic-messages'] as const;

/// Claude Code `env` switches that pick a cloud platform; a provider profile
/// owns them along with every `ANTHROPIC_*` variable.
const CLAUDE_MANAGED_ENV_SWITCHES = new Set(['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']);
/// Top-level Claude Code settings keys a provider profile owns (besides the
/// managed `env` entries).
const CLAUDE_MANAGED_TOP_LEVEL_KEYS = new Set(['model', 'apiKeyHelper']);

/** Whether a Claude Code settings key is owned by the active provider
 * profile, so switching profiles rewrites (or removes) it. `scope` is `env`
 * for variables inside `env`, `top` for top-level settings keys. Follows
 * the managed-key list in the backend's `src/agent_providers/claude.rs`. */
export function isClaudeManagedKey(scope: 'env' | 'top', name: string): boolean {
  return scope === 'env'
    ? name.startsWith('ANTHROPIC_') || CLAUDE_MANAGED_ENV_SWITCHES.has(name)
    : CLAUDE_MANAGED_TOP_LEVEL_KEYS.has(name);
}

/** Keys of a Claude Code profile's settingsConfig that the backend no longer
 * writes when switching to it: unmanaged top-level keys as is, unmanaged
 * `env` variables as `env.NAME`. */
export function claudeUnmanagedKeys(settingsConfig: unknown): string[] {
  const settings = asRecord(settingsConfig);
  return Object.entries(settings).flatMap(([key, value]) => {
    if (key === 'env') {
      return Object.keys(asRecord(value)).filter((name) => !isClaudeManagedKey('env', name)).map((name) => `env.${name}`);
    }
    return isClaudeManagedKey('top', key) ? [] : [key];
  });
}

/** Agents whose providers live side by side, one of them the default. */
export function isAdditiveAgent(agent: ManagedProviderAgent): boolean {
  return agent === 'pi' || agent === 'opencode' || agent === 'deepseek-harness' || agent === 'omp';
}

/// omp derives a model's thinking levels itself; its models.yml entries
/// only say whether the model reasons.
export function editsModelEfforts(agent: ManagedProviderAgent): boolean {
  return agent !== 'omp';
}

/// omp's chat transports (`api` in models.yml); the judgment-only APIs are
/// left to JSON mode.
export const OMP_API_KINDS = [
  'openai-completions',
  'openai-responses',
  'openai-codex-responses',
  'azure-openai-responses',
  'anthropic-messages',
  'bedrock-converse-stream',
  'google-generative-ai',
  'google-gemini-cli',
  'google-vertex',
] as const;

/// Per-model pricing in USD per million tokens, as typed; an empty field is
/// undeclared.
export type ModelCostForm = {
  input: string;
  output: string;
  cacheRead: string;
  cacheWrite: string;
};

export const COST_FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const;

const emptyCost = (): ModelCostForm => ({ input: '', output: '', cacheRead: '', cacheWrite: '' });

/// Per-model editor row shared by the additive agents: the form edits this
/// normalized shape; buildSettingsConfig maps it back to each native schema.
export type ModelFormEntry = {
  id: string;
  name: string;
  contextWindow: string;
  maxTokens: string;
  reasoning: boolean;
  efforts: string[];
  /** Image input: `null` while the entry declares no input types, leaving
   * the CLI's catalog (or its default) in charge. */
  imageInput: boolean | null;
  cost: ModelCostForm;
};

export const emptyModelEntry = (id: string): ModelFormEntry => ({
  id,
  name: '',
  contextWindow: '',
  maxTokens: '',
  reasoning: false,
  efforts: [],
  imageInput: null,
  cost: emptyCost(),
});

/// DeepSeek Harness never reads pricing (its pi-ai schema has no `cost`), so
/// only the other additive agents edit it.
export function editsModelCost(agent: ManagedProviderAgent): boolean {
  return agent !== 'deepseek-harness';
}

/// Grok Build credential source: the `grok login` session kept in auth.json
/// (official subscription) or a per-model API key in config.toml.
export type GrokAuthMode = 'subscription' | 'api';

export const GROK_API_BACKENDS = ['chat_completions', 'responses', 'messages'] as const;

/// Public xAI API endpoint Grok Build uses when a model sets no base_url.
export const GROK_XAI_BASE_URL = 'https://api.x.ai/v1';

export type ProviderFormValues = {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  reasoningEffort: string;
  /** Pi `api`; Grok Build `api_backend`. */
  apiKind: string;
  authMode: GrokAuthMode;
  /** Codex `model_context_window` (top-level TOML number). */
  contextWindow: string;
  models: ModelFormEntry[];
};

export const emptyFormValues: ProviderFormValues = {
  name: '',
  baseUrl: '',
  apiKey: '',
  model: '',
  reasoningEffort: '',
  apiKind: '',
  authMode: 'api',
  contextWindow: '',
  models: [],
};

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberField(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

/// A price field: any finite number ≥ 0 (prices are fractional).
export function parseNonNegative(text: string): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function nonNegativeField(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? String(value) : '';
}

/// Image support from a declared input-type list; `null` when undeclared.
function imageInputFrom(input: unknown): boolean | null {
  return Array.isArray(input) ? input.includes('image') : null;
}

/// The input-type list to write: other declared types survive, text is
/// always present, image follows the toggle. `undefined` keeps it undeclared.
function inputList(previous: unknown, imageInput: boolean | null): unknown[] | undefined {
  if (imageInput === null) return Array.isArray(previous) ? [...previous] : undefined;
  const kept = (Array.isArray(previous) ? previous : []).filter(
    (type): type is string => typeof type === 'string' && type !== 'text' && type !== 'image',
  );
  return ['text', ...(imageInput ? ['image'] : []), ...kept];
}

/// Pi/omp `cost` and OpenCode `cost` (`cache_read`/`cache_write`).
const COST_KEYS = {
  camel: { input: 'input', output: 'output', cacheRead: 'cacheRead', cacheWrite: 'cacheWrite' },
  snake: { input: 'input', output: 'output', cacheRead: 'cache_read', cacheWrite: 'cache_write' },
} as const;

function costFrom(value: unknown, keys: (typeof COST_KEYS)[keyof typeof COST_KEYS]): ModelCostForm {
  const cost = asRecord(value);
  return {
    input: nonNegativeField(cost[keys.input]),
    output: nonNegativeField(cost[keys.output]),
    cacheRead: nonNegativeField(cost[keys.cacheRead]),
    cacheWrite: nonNegativeField(cost[keys.cacheWrite]),
  };
}

/// Writes the four prices into `entry.cost`, keeping other cost keys (Pi's
/// `tiers`): a set price is written, a cleared one removed, and clearing all
/// four drops `cost`. OpenCode requires `input` and `output` together, so a
/// missing one of those is written as 0 (its own default for an unset price).
function applyCost(
  entry: Record<string, unknown>,
  form: ModelCostForm,
  keys: (typeof COST_KEYS)[keyof typeof COST_KEYS],
) {
  const values = COST_FIELDS.map((field) => [field, keys[field], parseNonNegative(form[field])] as const);
  if (values.every(([, , value]) => value === undefined)) {
    delete entry.cost;
    return;
  }
  const cost: Record<string, unknown> = { ...asRecord(entry.cost) };
  for (const [field, key, value] of values) {
    if (value !== undefined) cost[key] = value;
    else if (keys === COST_KEYS.snake && (field === 'input' || field === 'output')) cost[key] = 0;
    else delete cost[key];
  }
  entry.cost = cost;
}

export function parsePositiveInt(text: string): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

function codexConfigText(settings: Record<string, unknown> | undefined): string {
  return asString(settings?.config);
}

/** Selects TOML tables by header: a string matches as a name prefix, a
 * function decides exactly. */
type TableMatcher = string | ((name: string) => boolean);

function tableMatches(matcher: TableMatcher | undefined, name: string): boolean {
  if (matcher === undefined) return true;
  return typeof matcher === 'string' ? name.startsWith(matcher) : matcher(name);
}

function tableHeader(line: string): string | undefined {
  return line.match(/^\s*\[([^\]]+)\]/)?.[1].trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Pull the scalar named `key` out of a TOML document's top level or a table. */
function tomlScalar(text: string, key: string, withinTable?: TableMatcher): string {
  let inTargetTable = withinTable === undefined;
  for (const line of text.split('\n')) {
    const header = tableHeader(line);
    if (header !== undefined) {
      inTargetTable = withinTable !== undefined && tableMatches(withinTable, header);
      continue;
    }
    if (!inTargetTable) continue;
    const match = line.match(new RegExp(`^\\s*${escapeRegExp(key)}\\s*=\\s*"([^"]*)"`));
    if (match) return match[1];
  }
  return '';
}

/** Reads a bare integer `key = <n>` from the TOML top level. */
function tomlNumber(text: string, key: string): string {
  let inTable = false;
  for (const line of text.split('\n')) {
    if (/^\s*\[[^\]]+\]/.test(line)) {
      inTable = true;
      continue;
    }
    if (inTable) continue;
    const match = line.match(new RegExp(`^\\s*${key}\\s*=\\s*(\\d+)`));
    if (match) return match[1];
  }
  return '';
}

/** Replaces `key = "…"` lines in the TOML top level or a matching table.
 * Inserts the key when absent instead of dropping user config: into the
 * first matching table, or a new `[newTable]` (defaults to a string matcher). */
function patchTomlScalar(
  text: string,
  key: string,
  value: string,
  withinTable?: TableMatcher,
  newTable: string | undefined = typeof withinTable === 'string' ? withinTable : undefined,
): string {
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const assignment = `${key} = "${escaped}"`;
  const keyPattern = new RegExp(`^\\s*${escapeRegExp(key)}\\s*=`);
  const lines = text.split('\n');
  let inTargetTable = withinTable === undefined;
  let replaced = false;
  let firstTableLine = -1;
  const out = lines.map((line, index) => {
    const header = tableHeader(line);
    if (header !== undefined) {
      inTargetTable = withinTable !== undefined && tableMatches(withinTable, header);
      if (inTargetTable && firstTableLine < 0) firstTableLine = index;
      return line;
    }
    if (!inTargetTable || replaced) return line;
    if (keyPattern.test(line)) {
      replaced = true;
      return assignment;
    }
    return line;
  });
  if (replaced) return out.join('\n');
  if (withinTable === undefined) {
    return `${assignment}\n${text.startsWith('\n') ? '' : '\n'}${text}`;
  }
  if (firstTableLine >= 0) {
    // Table exists without the key: a second header would be invalid TOML.
    out.splice(firstTableLine + 1, 0, assignment);
    return out.join('\n');
  }
  if (newTable === undefined) return text;
  const head = text.trimEnd();
  return `${head}${head ? '\n\n' : ''}[${newTable}]\n${assignment}\n`;
}

/** Drops `key = …` lines on the TOML top level or inside the matching tables. */
function removeTomlKey(text: string, key: string, withinTable?: TableMatcher): string {
  const keyPattern = new RegExp(`^\\s*${escapeRegExp(key)}\\s*=`);
  let inTargetTable = withinTable === undefined;
  return text
    .split('\n')
    .filter((line) => {
      const header = tableHeader(line);
      if (header !== undefined) {
        inTargetTable = withinTable !== undefined && tableMatches(withinTable, header);
        return true;
      }
      return !(inTargetTable && keyPattern.test(line));
    })
    .join('\n');
}

/** Like patchTomlScalar but writes a bare integer on the TOML top level. */
function patchTomlNumber(text: string, key: string, value: number): string {
  const lines = text.split('\n');
  let inTable = false;
  let replaced = false;
  const out = lines.map((line) => {
    if (/^\s*\[[^\]]+\]/.test(line)) {
      inTable = true;
      return line;
    }
    if (inTable || replaced) return line;
    if (new RegExp(`^\\s*${key}\\s*=`).test(line)) {
      replaced = true;
      return `${key} = ${value}`;
    }
    return line;
  });
  if (replaced) return out.join('\n');
  return `${key} = ${value}\n${text.startsWith('\n') ? '' : '\n'}${text}`;
}

const CODEX_CONFIG_TEMPLATE = `model_provider = "custom"
model = "gpt-5"

[model_providers.custom]
name = "Custom"
base_url = "https://example.com/v1"
wire_api = "responses"
requires_openai_auth = true
`;

const isModelsTable = (name: string) => name === 'models';

/** `[model.<id>]` header for a Grok Build model entry (quoted unless bare). */
function grokModelHeader(id: string): string {
  return /^[A-Za-z0-9_-]+$/.test(id) ? `model.${id}` : `model."${id.replace(/"/g, '\\"')}"`;
}

function grokModelTable(id: string): (name: string) => boolean {
  const accepted = new Set([`model.${id}`, `model."${id}"`, `model.'${id}'`, grokModelHeader(id)]);
  return (name) => accepted.has(name);
}

type GrokAuthScope = { scope: string; entry: Record<string, unknown> };

function grokAuthScopes(settings: Record<string, unknown>): GrokAuthScope[] {
  return Object.entries(asRecord(settings.auth)).map(([scope, entry]) => ({ scope, entry: asRecord(entry) }));
}

/** Key from a `grok login --api-key` scope, which lives in auth.json. */
function grokAuthApiKey(settings: Record<string, unknown>): string {
  return asString(grokAuthScopes(settings).find(({ entry }) => entry.auth_mode === 'api_key')?.entry.key);
}

function grokHasSession(settings: Record<string, unknown>): boolean {
  return grokAuthScopes(settings).some(({ entry }) => entry.auth_mode !== 'api_key');
}

/** The `[models].default` entry: its catalog key, whether a `[model.<key>]`
 * table exists, and the model id sent to the API (`model`, else the key). */
function grokModelFields(config: string) {
  const key = tomlScalar(config, 'default', isModelsTable);
  const table = key ? grokModelTable(key) : () => false;
  return {
    key,
    hasTable: Boolean(key) && config.split('\n').some((line) => {
      const header = tableHeader(line);
      return header !== undefined && table(header);
    }),
    model: tomlScalar(config, 'model', table) || key,
    apiKey: tomlScalar(config, 'api_key', table),
    baseUrl: tomlScalar(config, 'base_url', table),
    apiBackend: tomlScalar(config, 'api_backend', table),
  };
}

function grokExtract(settings: Record<string, unknown>, isNew: boolean) {
  const fields = grokModelFields(codexConfigText(settings));
  const authApiKey = grokAuthApiKey(settings);
  const authMode: GrokAuthMode = grokHasSession(settings)
    ? 'subscription'
    : fields.apiKey || fields.baseUrl || authApiKey || isNew
      ? 'api'
      : 'subscription';
  return { ...fields, apiKey: fields.apiKey || authApiKey, authMode };
}

/// Subscription: keep the stored `grok login` session and let it
/// authenticate the default model (a per-model api_key would win over it).
/// API: `[models].default` points at a `[model.<key>]` entry carrying the
/// key. An existing entry keeps its catalog key when the model id changes so
/// a masked api_key still restores against the stored profile. auth.json is
/// dropped on activation unless it only holds an unchanged
/// `grok login --api-key` scope.
function grokSettingsFromForm(
  form: ProviderFormValues,
  previous: Record<string, unknown>,
): Record<string, unknown> {
  let config = codexConfigText(previous);
  const before = grokModelFields(config);
  const model = form.model.trim() || before.model;
  const previousAuth = previous.auth && typeof previous.auth === 'object' ? previous.auth : null;
  if (form.authMode === 'subscription') {
    if (model) {
      const key = before.hasTable && before.model === model ? before.key : model;
      config = patchTomlScalar(config, 'default', key, isModelsTable, 'models');
      config = removeTomlKey(config, 'api_key', grokModelTable(key));
    }
    return { auth: previousAuth, config };
  }
  const authApiKey = grokAuthApiKey(previous);
  const keepAuthKey = !before.apiKey && Boolean(authApiKey) && form.apiKey.trim() === authApiKey
    && !grokHasSession(previous);
  if (!model) return { auth: keepAuthKey ? previousAuth : null, config };
  const key = before.hasTable ? before.key : model;
  const table = grokModelTable(key);
  const header = grokModelHeader(key);
  config = patchTomlScalar(config, 'default', key, isModelsTable, 'models');
  config = patchTomlScalar(config, 'model', model, table, header);
  const baseUrl = form.baseUrl.trim() || tomlScalar(config, 'base_url', table) || GROK_XAI_BASE_URL;
  config = patchTomlScalar(config, 'base_url', baseUrl, table, header);
  if (form.apiKey.trim() && !keepAuthKey) config = patchTomlScalar(config, 'api_key', form.apiKey.trim(), table, header);
  if (form.apiKind.trim()) config = patchTomlScalar(config, 'api_backend', form.apiKind.trim(), table, header);
  if (form.name.trim()) config = patchTomlScalar(config, 'name', form.name.trim(), table, header);
  return { auth: keepAuthKey ? previousAuth : null, config };
}

/** Anything carrying a stored/live provider config — a profile, or an
 * unmanaged live node wrapped as `{ name, settingsConfig }`. */
export type ProviderConfigSource = {
  name?: string;
  settingsConfig?: unknown;
};

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}

function piEntryToForm(entry: Record<string, unknown>): ModelFormEntry {
  const map = asRecord(entry.thinkingLevelMap);
  const reasoning = entry.reasoning === true;
  return {
    id: asString(entry.id),
    name: asString(entry.name),
    contextWindow: numberField(entry.contextWindow),
    maxTokens: numberField(entry.maxTokens),
    reasoning,
    imageInput: imageInputFrom(entry.input),
    cost: costFrom(entry.cost, COST_KEYS.camel),
    // Mirrors the backend's pi_supported_thinking_levels: absent means enabled
    // for the classic levels; xhigh/max must be declared; null disables.
    efforts: reasoning
      ? PI_THINKING_LEVELS.filter((level) => {
          if (map[level] === null) return false;
          if (level === 'xhigh' || level === 'max') return level in map;
          return true;
        })
      : [],
  };
}

/// A dsh pi-ai model: `reasoningEfforts` maps each offered level to its wire
/// value (`null` turns one off, `false` turns reasoning off).
function dshEntryToForm(entry: Record<string, unknown>): ModelFormEntry {
  const efforts = entry.reasoningEfforts;
  const reasoning = Boolean(efforts) && typeof efforts === 'object';
  const map = asRecord(efforts);
  return {
    id: asString(entry.id),
    name: asString(entry.name),
    contextWindow: numberField(entry.contextWindow),
    maxTokens: numberField(entry.maxTokens),
    reasoning,
    efforts: reasoning ? PI_THINKING_LEVELS.filter((level) => level in map && map[level] !== null) : [],
    imageInput: imageInputFrom(entry.input),
    cost: emptyCost(),
  };
}

function opencodeEntryToForm(id: string, entry: Record<string, unknown>): ModelFormEntry {
  const limit = asRecord(entry.limit);
  const variants = asRecord(entry.variants);
  return {
    id,
    name: asString(entry.name),
    contextWindow: numberField(limit.context),
    maxTokens: numberField(limit.output),
    reasoning: entry.reasoning === true,
    efforts: OPENCODE_THINKING_LEVELS.filter(
      (level) => level in variants && asRecord(variants[level]).disabled !== true,
    ),
    imageInput: imageInputFrom(asRecord(entry.modalities).input),
    cost: costFrom(entry.cost, COST_KEYS.snake),
  };
}

/// The `env` variable holding a Claude Code profile's key:
/// `ANTHROPIC_AUTH_TOKEN` wins, as in Claude Code itself; a profile that only
/// has `ANTHROPIC_API_KEY` keeps using it.
function claudeApiKeyEnvName(env: Record<string, unknown>): 'ANTHROPIC_AUTH_TOKEN' | 'ANTHROPIC_API_KEY' {
  return env.ANTHROPIC_AUTH_TOKEN == null && env.ANTHROPIC_API_KEY != null ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN';
}

export function extractFormValues(
  agent: ManagedProviderAgent,
  source?: ProviderConfigSource,
): ProviderFormValues {
  const settings = asRecord(source?.settingsConfig);
  const base = { ...emptyFormValues, name: source?.name ?? '' };
  switch (agent) {
    case 'claude-code': {
      const env = asRecord(settings.env);
      return {
        ...base,
        baseUrl: asString(env.ANTHROPIC_BASE_URL),
        apiKey: asString(env[claudeApiKeyEnvName(env)]),
        model: asString(env.ANTHROPIC_MODEL),
      };
    }
    case 'codex': {
      const config = codexConfigText(settings);
      const auth = asRecord(settings.auth);
      return {
        ...base,
        baseUrl: tomlScalar(config, 'base_url', 'model_providers.'),
        apiKey: asString(auth.OPENAI_API_KEY),
        model: tomlScalar(config, 'model'),
        reasoningEffort: tomlScalar(config, 'model_reasoning_effort'),
        contextWindow: tomlNumber(config, 'model_context_window'),
      };
    }
    case 'grok-build': {
      const grok = grokExtract(settings, source === undefined);
      return {
        ...base,
        authMode: grok.authMode,
        baseUrl: grok.baseUrl,
        apiKey: grok.apiKey,
        model: grok.model,
        apiKind: grok.apiBackend,
      };
    }
    case 'opencode': {
      const options = asRecord(settings.options);
      return {
        ...base,
        baseUrl: asString(options.baseURL ?? options.baseUrl),
        apiKey: asString(options.apiKey),
        models: Object.entries(asRecord(settings.models)).map(([id, entry]) =>
          opencodeEntryToForm(id, asRecord(entry)),
        ),
      };
    }
    case 'pi':
    case 'omp': {
      const models = Array.isArray(settings.models) ? settings.models : [];
      return {
        ...base,
        baseUrl: asString(settings.baseUrl),
        apiKey: asString(settings.apiKey),
        apiKind: asString(settings.api),
        models: models.map((model) => piEntryToForm(asRecord(model))).filter((m) => m.id),
      };
    }
    case 'deepseek-harness': {
      const models = Array.isArray(settings.models) ? settings.models : [];
      return {
        ...base,
        baseUrl: asString(settings.baseURL),
        apiKey: asString(settings.apiKey),
        apiKind: asString(settings.api),
        models: models.map((model) => dshEntryToForm(asRecord(model))).filter((m) => m.id),
      };
    }
  }
}

function codexConfigFromForm(
  form: ProviderFormValues,
  existing: Record<string, unknown> | undefined,
): string {
  let config = codexConfigText(existing).trim() || CODEX_CONFIG_TEMPLATE;
  if (form.model.trim()) config = patchTomlScalar(config, 'model', form.model.trim());
  // An empty effort or window means Codex's per-model default: drop the key.
  const effort = form.reasoningEffort.trim();
  config = effort
    ? patchTomlScalar(config, 'model_reasoning_effort', effort)
    : removeTomlKey(config, 'model_reasoning_effort');
  const contextWindow = parsePositiveInt(form.contextWindow);
  config = contextWindow
    ? patchTomlNumber(config, 'model_context_window', contextWindow)
    : removeTomlKey(config, 'model_context_window');
  const providerTable = tomlScalar(config, 'model_provider') || 'custom';
  config = patchTomlScalar(config, 'model_provider', providerTable);
  if (form.baseUrl.trim()) {
    config = patchTomlScalar(config, 'base_url', form.baseUrl.trim(), `model_providers.${providerTable}`);
  }
  if (form.name.trim()) {
    config = patchTomlScalar(config, 'name', form.name.trim(), `model_providers.${providerTable}`);
  }
  return config;
}

function applyName(entry: Record<string, unknown>, model: ModelFormEntry) {
  const name = model.name.trim();
  if (name) entry.name = name;
  else delete entry.name;
}

/// Model ids typed into the add field, split on spaces, commas and lines.
export function modelIdsFromText(modelsText: string): string[] {
  return modelsText
    .split(/[\s,]+/)
    .map((id) => id.trim())
    .filter(Boolean);
}

/// Pi, omp and dsh pi-ai routes declare input types as `input`.
function applyInput(entry: Record<string, unknown>, model: ModelFormEntry) {
  const input = inputList(entry.input, model.imageInput);
  if (input) entry.input = input;
  else delete entry.input;
}

function applyReasoningFlag(entry: Record<string, unknown>, model: ModelFormEntry, existing: Record<string, unknown>) {
  if (model.reasoning) entry.reasoning = true;
  else if ('reasoning' in existing) entry.reasoning = false;
  else delete entry.reasoning;
}

/// Pi `models[]` entry: reasoning levels land in thinkingLevelMap where an
/// enabled level keeps its existing provider mapping (identity by default)
/// and a disabled level is `null`. The map is left alone when reasoning is
/// off so re-enabling restores the previous choices.
function piModelEntry(model: ModelFormEntry, existing: Record<string, unknown>): Record<string, unknown> {
  const entry: Record<string, unknown> = { ...existing, id: model.id };
  applyName(entry, model);
  const contextWindow = parsePositiveInt(model.contextWindow);
  if (contextWindow) entry.contextWindow = contextWindow;
  else delete entry.contextWindow;
  const maxTokens = parsePositiveInt(model.maxTokens);
  if (maxTokens) entry.maxTokens = maxTokens;
  else delete entry.maxTokens;
  applyInput(entry, model);
  applyCost(entry, model.cost, COST_KEYS.camel);
  applyReasoningFlag(entry, model, existing);
  if (model.reasoning) {
    const previous = asRecord(existing.thinkingLevelMap);
    const map: Record<string, unknown> = {};
    for (const level of PI_THINKING_LEVELS) {
      map[level] = model.efforts.includes(level)
        ? (typeof previous[level] === 'string' ? previous[level] : level)
        : null;
    }
    entry.thinkingLevelMap = map;
  }
  return entry;
}

/// omp `models[]` entry: Pi's fields without a thinking-level map, which
/// omp does not read (it derives a reasoning model's levels).
function ompModelEntry(model: ModelFormEntry, existing: Record<string, unknown>): Record<string, unknown> {
  const entry: Record<string, unknown> = { ...existing, id: model.id };
  applyName(entry, model);
  const contextWindow = parsePositiveInt(model.contextWindow);
  if (contextWindow) entry.contextWindow = contextWindow;
  else delete entry.contextWindow;
  const maxTokens = parsePositiveInt(model.maxTokens);
  if (maxTokens) entry.maxTokens = maxTokens;
  else delete entry.maxTokens;
  applyInput(entry, model);
  applyCost(entry, model.cost, COST_KEYS.camel);
  applyReasoningFlag(entry, model, existing);
  return entry;
}

/// dsh pi-ai `models[]` entry: offered levels keep their existing wire value
/// (the level name by default), the others are `null`; turning reasoning off
/// writes `false` only when the entry had a map, so the catalog's capability
/// otherwise still applies.
function dshModelEntry(model: ModelFormEntry, existing: Record<string, unknown>): Record<string, unknown> {
  const entry: Record<string, unknown> = { ...existing, id: model.id };
  applyName(entry, model);
  const contextWindow = parsePositiveInt(model.contextWindow);
  if (contextWindow) entry.contextWindow = contextWindow;
  else delete entry.contextWindow;
  const maxTokens = parsePositiveInt(model.maxTokens);
  if (maxTokens) entry.maxTokens = maxTokens;
  else delete entry.maxTokens;
  applyInput(entry, model);
  if (model.reasoning) {
    const previous = asRecord(existing.reasoningEfforts);
    entry.reasoningEfforts = Object.fromEntries(PI_THINKING_LEVELS.map((level) => [
      level,
      model.efforts.includes(level) ? (typeof previous[level] === 'string' ? previous[level] : level) : null,
    ]));
  } else if ('reasoningEfforts' in existing) {
    entry.reasoningEfforts = false;
  }
  return entry;
}

/// OpenCode `models.<id>` entry: context/output live under `limit` (the pair
/// is required by the config schema), effort choices are `variants` named by
/// level carrying `{reasoningEffort}`; unchecking an existing variant keeps
/// it with `disabled: true` so catalog-supplied variants can be turned off.
function opencodeModelEntry(model: ModelFormEntry, existing: Record<string, unknown>): Record<string, unknown> {
  const entry: Record<string, unknown> = { ...existing };
  applyName(entry, model);
  const context = parsePositiveInt(model.contextWindow);
  const output = parsePositiveInt(model.maxTokens);
  const previousLimit = asRecord(existing.limit);
  if (context || output) {
    const resolvedContext = context ?? positiveInt(previousLimit.context);
    const resolvedOutput = output ?? positiveInt(previousLimit.output);
    if (resolvedContext && resolvedOutput) {
      entry.limit = { ...previousLimit, context: resolvedContext, output: resolvedOutput };
    } else {
      // Incomplete pair: validateModelForm reports it before save.
      delete entry.limit;
    }
  } else {
    delete entry.limit;
  }
  // OpenCode (v1 config) declares input types under `modalities`, whose
  // `output` list it also requires.
  const modalities = asRecord(existing.modalities);
  const input = inputList(modalities.input, model.imageInput);
  if (input) {
    entry.modalities = { ...modalities, input, output: Array.isArray(modalities.output) ? modalities.output : ['text'] };
  }
  applyCost(entry, model.cost, COST_KEYS.snake);
  applyReasoningFlag(entry, model, existing);
  const previousVariants = asRecord(existing.variants);
  const variants: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(previousVariants)) {
    if (!(OPENCODE_THINKING_LEVELS as readonly string[]).includes(key)) variants[key] = value;
  }
  for (const level of OPENCODE_THINKING_LEVELS) {
    const previous = previousVariants[level];
    if (model.efforts.includes(level)) {
      const merged: Record<string, unknown> = { ...asRecord(previous), reasoningEffort: level };
      delete merged.disabled;
      variants[level] = merged;
    } else if (previous !== undefined) {
      variants[level] = { ...asRecord(previous), disabled: true };
    }
  }
  if (Object.keys(variants).length) entry.variants = variants;
  else delete entry.variants;
  return entry;
}

const invalidPositiveInt = (text: string) => text.trim() !== '' && parsePositiveInt(text) === undefined;

export type ModelEntryError = 'ap.invalidNumber' | 'ap.invalidCost' | 'ap.outputRequired';

/// One model row's check, the per-model part of the desktop's
/// `validateModelForm` (kept apart so the phone's model sheet can show it
/// while editing): positive integer limits, non-negative prices where the
/// agent reads them, and OpenCode's context/output pair, which a stored
/// `limit` (`existing`, the model's entry as saved) may complete.
export function validateModelEntry(
  agent: ManagedProviderAgent,
  model: ModelFormEntry,
  existing?: unknown,
): ModelEntryError | null {
  if (invalidPositiveInt(model.contextWindow) || invalidPositiveInt(model.maxTokens)) return 'ap.invalidNumber';
  if (
    editsModelCost(agent)
    && COST_FIELDS.some((field) => model.cost[field].trim() !== '' && parseNonNegative(model.cost[field]) === undefined)
  ) {
    return 'ap.invalidCost';
  }
  if (agent === 'opencode') {
    const hasContext = model.contextWindow.trim() !== '';
    const hasOutput = model.maxTokens.trim() !== '';
    if (hasContext !== hasOutput) {
      const limit = asRecord(asRecord(existing).limit);
      const fallback = hasContext ? positiveInt(limit.output) : positiveInt(limit.context);
      if (!fallback) return 'ap.outputRequired';
    }
  }
  return null;
}

/// The stored entry of each model id in an additive provider's config:
/// OpenCode keys `models` by id, the others list `{ id, … }`.
export function storedModelEntries(agent: ManagedProviderAgent, existing?: ProviderConfigSource): Record<string, unknown> {
  const settings = asRecord(existing?.settingsConfig);
  if (agent === 'opencode') return asRecord(settings.models);
  return Object.fromEntries(
    (Array.isArray(settings.models) ? settings.models : [])
      .map((model): [string, unknown] => [asString(asRecord(model).id), model])
      .filter(([id]) => id),
  );
}

/// Form-level validation for the structured model fields; returns an i18n
/// key on failure. buildSettingsConfig stays total — invalid numbers are
/// dropped there — so the editor surfaces the error before saving.
export function validateModelForm(
  agent: ManagedProviderAgent,
  form: ProviderFormValues,
  existing?: ProviderConfigSource,
): ModelEntryError | 'ap.modelRequired' | null {
  if (agent === 'codex') return invalidPositiveInt(form.contextWindow) ? 'ap.invalidNumber' : null;
  if (agent === 'grok-build') return form.authMode === 'api' && !form.model.trim() ? 'ap.modelRequired' : null;
  if (!isAdditiveAgent(agent)) return null;
  const stored = storedModelEntries(agent, existing);
  for (const model of form.models) {
    const error = validateModelEntry(agent, model, stored[model.id]);
    if (error) return error;
  }
  return null;
}

/** Build the settingsConfig written on save. Masked secrets pass through
 * unchanged — the backend restores the stored value server-side. */
export function buildSettingsConfig(
  agent: ManagedProviderAgent,
  form: ProviderFormValues,
  existing?: ProviderConfigSource,
): Record<string, unknown> {
  const previous = asRecord(existing?.settingsConfig);
  switch (agent) {
    case 'claude-code': {
      const env: Record<string, unknown> = { ...asRecord(previous.env) };
      // The key goes back where extractFormValues read it from, so a masked
      // value resolves against the same path on the backend.
      const keyName = claudeApiKeyEnvName(env);
      const fields: [string, string][] = [
        ['ANTHROPIC_BASE_URL', form.baseUrl],
        [keyName, form.apiKey],
        ['ANTHROPIC_MODEL', form.model],
      ];
      for (const [name, value] of fields) {
        if (value.trim()) env[name] = value.trim();
        else delete env[name];
      }
      // A cleared key clears the credential, not just the variable shown.
      if (!form.apiKey.trim()) {
        delete env.ANTHROPIC_AUTH_TOKEN;
        delete env.ANTHROPIC_API_KEY;
      }
      return { ...previous, env };
    }
    case 'codex': {
      const auth = form.apiKey.trim()
        ? { OPENAI_API_KEY: form.apiKey.trim() }
        : asRecord(previous.auth);
      return { auth, config: codexConfigFromForm(form, previous) };
    }
    case 'grok-build':
      return grokSettingsFromForm(form, previous);
    case 'opencode': {
      const options = { ...asRecord(previous.options) };
      if (form.baseUrl.trim()) options.baseURL = form.baseUrl.trim();
      if (form.apiKey.trim()) options.apiKey = form.apiKey.trim();
      const existingModels = asRecord(previous.models);
      const models = Object.fromEntries(
        form.models.map((model) => [
          model.id,
          opencodeModelEntry(model, asRecord(existingModels[model.id])),
        ]),
      );
      return { ...previous, options, models };
    }
    case 'pi':
    case 'omp': {
      const existingById = new Map<string, Record<string, unknown>>();
      if (Array.isArray(previous.models)) {
        for (const model of previous.models) {
          const record = asRecord(model);
          const id = asString(record.id);
          if (id) existingById.set(id, record);
        }
      }
      const entry = agent === 'omp' ? ompModelEntry : piModelEntry;
      const models = form.models.map((model) => entry(model, existingById.get(model.id) ?? {}));
      const next: Record<string, unknown> = { ...previous, models };
      if (form.baseUrl.trim()) next.baseUrl = form.baseUrl.trim();
      if (form.apiKey.trim()) next.apiKey = form.apiKey.trim();
      if (form.apiKind.trim()) next.api = form.apiKind.trim();
      return next;
    }
    case 'deepseek-harness': {
      const next: Record<string, unknown> = { ...previous };
      if (form.baseUrl.trim()) next.baseURL = form.baseUrl.trim();
      else delete next.baseURL;
      if (form.apiKey.trim()) next.apiKey = form.apiKey.trim();
      // The built-in DeepSeek route has no protocol or model list of its own.
      if (!form.apiKind.trim()) return next;
      next.api = form.apiKind.trim();
      if (form.name.trim()) next.displayName = form.name.trim();
      const existingById = new Map<string, Record<string, unknown>>();
      for (const model of Array.isArray(previous.models) ? previous.models : []) {
        const record = asRecord(model);
        if (asString(record.id)) existingById.set(asString(record.id), record);
      }
      next.models = form.models.map((model) => dshModelEntry(model, existingById.get(model.id) ?? {}));
      return next;
    }
  }
}

/** Declared model ids of a stored provider, used for the activate selector. */
export function providerModelIds(agent: ManagedProviderAgent, settings: Record<string, unknown>): string[] {
  switch (agent) {
    case 'opencode':
      return Object.keys(asRecord(settings.models));
    case 'pi':
    case 'omp':
    case 'deepseek-harness':
      return (Array.isArray(settings.models) ? settings.models : [])
        .map((model) => asString(asRecord(model).id))
        .filter(Boolean);
    case 'claude-code':
      return [asString(asRecord(settings.env).ANTHROPIC_MODEL)].filter(Boolean);
    case 'codex':
      return [tomlScalar(codexConfigText(settings), 'model')].filter(Boolean);
    case 'grok-build':
      return [grokModelFields(codexConfigText(settings)).model].filter(Boolean);
  }
}

/** Human-readable endpoint for the provider card; Grok Build subscription
 * profiles show the signed-in account instead. */
export function providerBaseUrl(agent: ManagedProviderAgent, settings: Record<string, unknown>): string {
  switch (agent) {
    case 'claude-code':
      return asString(asRecord(settings.env).ANTHROPIC_BASE_URL);
    case 'codex':
      return tomlScalar(codexConfigText(settings), 'base_url', 'model_providers.');
    case 'grok-build': {
      const session = grokAuthScopes(settings).find(({ entry }) => entry.auth_mode !== 'api_key');
      return asString(session?.entry.email) || grokModelFields(codexConfigText(settings)).baseUrl;
    }
    case 'opencode': {
      const options = asRecord(settings.options);
      return asString(options.baseURL ?? options.baseUrl);
    }
    case 'pi':
    case 'omp':
      return asString(settings.baseUrl);
    case 'deepseek-harness':
      return asString(settings.baseURL);
  }
}

/// `api` values pi supports in models.json (built-in APIs plus gateway
/// protocols), from the desktop's `AgentProvidersPanel`.
export const PI_API_KINDS = [
  'openai-completions',
  'openai-responses',
  'azure-openai-responses',
  'openai-codex-responses',
  'anthropic-messages',
  'google-generative-ai',
  'google-vertex',
  'mistral-conversations',
  'bedrock-converse-stream',
  'pi-messages',
] as const;

/** The protocols a provider's `apiKind` can pick; a value the list lacks stays selectable. */
export function apiKindOptions(agent: ManagedProviderAgent, current: string): string[] {
  const known: readonly string[] = agent === 'omp' ? OMP_API_KINDS : agent === 'deepseek-harness' ? DSH_API_KINDS
    : agent === 'grok-build' ? GROK_API_BACKENDS : PI_API_KINDS;
  return current && !known.includes(current) ? [...known, current] : [...known];
}

/** What a secret input shows: never the mask the backend sent. */
export const shownSecret = (value: string) => (value === MASKED_SECRET ? '' : value);

/** A typed value replaces the stored secret; emptying the input goes back to the stored one (the mask), if any. */
export function typedSecret(typed: string, stored: boolean): string {
  return typed ? typed : stored ? MASKED_SECRET : '';
}

/**
 * What a provider editor starts from: a stored profile, or an unmanaged
 * provider in the live config being adopted (its node as the config).
 */
export type ProviderSource = ProviderConfigSource & Partial<Pick<AgentProviderInput, 'websiteUrl' | 'category' | 'notes' | 'icon' | 'iconColor' | 'sortIndex'>>;

/** The form for a new provider (no source) or a stored one. A new dsh route starts as a custom one, which needs a protocol. */
export function initialFormValues(agent: ManagedProviderAgent, source?: ProviderSource): ProviderFormValues {
  const values = extractFormValues(agent, source);
  return agent === 'deepseek-harness' && !source ? { ...values, apiKind: DSH_API_KINDS[0] } : values;
}

/**
 * What saving the form writes: the edited name and config, with the profile's
 * other fields (website, notes, icon…) kept. Masked secrets pass through.
 */
export function providerInput(agent: ManagedProviderAgent, form: ProviderFormValues, source?: ProviderSource): AgentProviderInput {
  const kept: Partial<AgentProviderInput> = source ? {
    websiteUrl: source.websiteUrl, category: source.category, notes: source.notes,
    icon: source.icon, iconColor: source.iconColor, sortIndex: source.sortIndex,
  } : {};
  const defined = Object.fromEntries(Object.entries(kept).filter(([, value]) => value !== undefined));
  return { ...defined, name: form.name.trim(), settingsConfig: buildSettingsConfig(agent, form, source) };
}

/** The JSON mode's text as a settingsConfig: a JSON object, else null. */
export function parseSettingsConfig(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? asRecord(value) : null;
  } catch {
    return null;
  }
}

/** The adopt editor's source: the live node, named by its own `name` when it has one. */
export function adoptSource(nodeId: string, node: unknown): ProviderSource {
  const settingsConfig = asRecord(node);
  const name = typeof settingsConfig.name === 'string' && settingsConfig.name.trim() ? settingsConfig.name.trim() : nodeId;
  return { name, settingsConfig };
}

export type TransferParse = { ok: true; transfer: AgentProviderTransfer } | { ok: false; error: string };

const managedAgent = (value: unknown) => MANAGED_PROVIDER_AGENTS.find((agent) => agent === value);

/**
 * Reads an export file for `agent` (the desktop's import checks): the
 * TodeX format with a providers list, for the same agent.
 */
export function parseProviderTransfer(text: string, agent: ManagedProviderAgent): TransferParse {
  let parsed: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: t('ap.importInvalid') };
    parsed = asRecord(value);
  } catch {
    return { ok: false, error: t('ap.importInvalid') };
  }
  const providers = parsed.providers;
  if (parsed.format !== AGENT_PROVIDER_TRANSFER_FORMAT || !Array.isArray(providers)) return { ok: false, error: t('ap.importInvalid') };
  const fileAgent = managedAgent(parsed.agent);
  if (fileAgent !== agent) {
    return { ok: false, error: t('ap.importWrongAgent', { agent: fileAgent ? providerDisplayName(fileAgent) : String(parsed.agent) }) };
  }
  const items = providers.flatMap((item: unknown) => {
    const record = asRecord(item);
    const { id, name } = record;
    if (typeof id !== 'string' || typeof name !== 'string') return [];
    return [{ ...record, id, name, settingsConfig: asRecord(record.settingsConfig) }];
  });
  if (items.length !== providers.length) return { ok: false, error: t('ap.importInvalid') };
  return {
    ok: true,
    transfer: {
      format: AGENT_PROVIDER_TRANSFER_FORMAT,
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      agent,
      exportedAt: typeof parsed.exportedAt === 'number' ? parsed.exportedAt : 0,
      providers: items,
    },
  };
}

/** An export as the desktop writes its file. */
export const transferJson = (transfer: AgentProviderTransfer) => `${JSON.stringify(transfer, null, 2)}\n`;

/** The desktop's export file name, `todex-<agent>-providers-<yyyymmdd-hhmmss>.json`. */
export function transferFileName(agent: ManagedProviderAgent, now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `todex-${agent}-providers-${stamp}.json`;
}

export type AgentProvidersApi = Pick<
  V2ApiClient,
  | 'listAgentProviders'
  | 'activateAgentProvider'
  | 'deleteAgentProvider'
  | 'upsertAgentProvider'
  | 'importLiveAgentProvider'
  | 'exportAgentProviders'
  | 'importAgentProviders'
  | 'previewAgentProviderModels'
>;

export type AccountsNotice = { status: 'success' | 'danger' | 'default'; title: string };

export type AccountsState = {
  agents: AgentProvidersResponse['agents'];
  loading: boolean;
  error?: string;
  /** The action running: `activate:<id>`, `delete:<id>`, `save`, `import-live`, `export` or `import`. */
  busy?: string;
};

/**
 * One backend's provider accounts (the desktop's `AgentProvidersPanel`).
 * Activating and deleting rewrite the agent's global config; the screens
 * ask before both. Error texts come from the backend, which never echoes
 * a secret; the session adds none.
 */
export class AgentProviderAccounts {
  readonly state: Store<AccountsState> = createStore<AccountsState>({ agents: {}, loading: true });
  private generation = 0;
  private readonly changed = new Set<ManagedProviderAgent>();

  constructor(
    private readonly api: () => AgentProvidersApi | null,
    private readonly notify: (notice: AccountsNotice) => void,
  ) {}

  bucket(agent: ManagedProviderAgent): AgentProviderBucket | undefined {
    return this.state.get().agents[agent];
  }

  /** Returns true once when `agent` had at least one saved account change since last consumed. */
  consumeChanged(agent: ManagedProviderAgent): boolean {
    if (!this.changed.has(agent)) return false;
    this.changed.delete(agent);
    return true;
  }

  async refresh(quiet = false): Promise<void> {
    const generation = ++this.generation;
    const api = this.api();
    if (!api) {
      this.patch({ loading: false, error: t('history.notConnected') });
      return;
    }
    if (!quiet) this.patch({ loading: true, error: undefined });
    try {
      const response = await api.listAgentProviders();
      if (generation !== this.generation) return;
      this.patch({ agents: response.agents, loading: false, error: undefined });
    } catch (error) {
      if (generation !== this.generation) return;
      this.patch(quiet ? { loading: false } : { loading: false, error: error instanceof Error ? error.message : t('ap.readFailed') });
    }
  }

  /** Makes a provider the current one (exclusive agents) or the default (DeepSeek Harness). */
  activate(agent: ManagedProviderAgent, id: string): Promise<boolean> {
    return this.run(`activate:${id}`, (api) => api.activateAgentProvider(agent, id), 'ap.activated', undefined, agent);
  }

  remove(agent: ManagedProviderAgent, id: string): Promise<boolean> {
    return this.run(`delete:${id}`, async (api) => {
      await api.deleteAgentProvider(agent, id);
      await this.refresh(true);
    }, 'ap.deleted', undefined, agent);
  }

  /**
   * Saves a provider. Adopting an unmanaged provider imports it from the
   * live config first (an existing profile of that id is fine), then writes
   * the reviewed form over it.
   */
  save(agent: ManagedProviderAgent, id: string, input: AgentProviderInput, adopt = false): Promise<boolean> {
    return this.run('save', async (api) => {
      if (adopt) {
        try {
          await api.importLiveAgentProvider(agent, id, input.name);
        } catch (error) {
          if (!isConflictError(error)) throw error;
        }
      }
      return api.upsertAgentProvider(agent, id, input);
    }, 'ap.saved', undefined, agent);
  }

  /** Stores the live config, which differs from the current provider, as a provider. */
  importLive(agent: ManagedProviderAgent): Promise<boolean> {
    return this.run('import-live', (api) => api.importLiveAgentProvider(agent, 'imported', t('ap.importedName')), 'ap.imported', undefined, agent);
  }

  /** The agent's providers with their secrets in clear; null when the read failed (already reported). */
  async exportProviders(agent: ManagedProviderAgent): Promise<AgentProviderTransfer | null> {
    let transfer: AgentProviderTransfer | null = null;
    await this.run('export', async (api) => { transfer = await api.exportAgentProviders(agent); });
    return transfer;
  }

  /** Upserts every provider in the file by id; others stay, the current one is kept. */
  importProviders(agent: ManagedProviderAgent, transfer: AgentProviderTransfer): Promise<boolean> {
    return this.run('import', (api) => api.importAgentProviders(agent, transfer), undefined, t('ap.importedCount', { count: transfer.providers.length }), agent);
  }

  /**
   * The models the provider's endpoint lists, for a config not saved yet.
   * The backend resolves masked secrets against the stored profile or live
   * node of the same id. Throws on failure.
   */
  async previewModels(agent: ManagedProviderAgent, id: string, settingsConfig: Record<string, unknown>): Promise<{ id: string; name: string }[]> {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    return (await api.previewAgentProviderModels(agent, id || 'preview', settingsConfig)).models;
  }

  /** Stops answers still in flight from landing (the screen left or switched backend). */
  dispose(): void {
    this.generation += 1;
  }

  private async run(
    key: string,
    action: (api: AgentProvidersApi) => Promise<AgentProviderBucket | void>,
    success?: 'ap.activated' | 'ap.deleted' | 'ap.saved' | 'ap.imported',
    successText?: string,
    mutatedAgent?: ManagedProviderAgent,
  ): Promise<boolean> {
    const api = this.api();
    if (!api || this.state.get().busy) return false;
    this.patch({ busy: key });
    try {
      const next = await action(api);
      if (mutatedAgent) this.changed.add(mutatedAgent);
      if (next) this.state.set((state) => ({ ...state, agents: { ...state.agents, [next.agent]: next } }));
      const title = successText ?? (success ? t(success) : undefined);
      if (title) this.notify({ status: 'success', title });
      return true;
    } catch (error) {
      this.notify({ status: 'danger', title: error instanceof Error ? error.message : t('ap.failed') });
      return false;
    } finally {
      this.patch({ busy: undefined });
    }
  }

  private patch(patch: Partial<AccountsState>): void {
    this.state.set((state) => ({ ...state, ...patch }));
  }
}

export type ActiveConversationForRestart = {
  conversationId: string;
  ephemeral: boolean;
  archived: boolean;
  busy: boolean;
  runtimeStop: boolean;
  regionBlocked: boolean;
  linkEpoch: number;
};

export type RestartAgentProviderDeps = {
  invalidateModels: (backendId: string, agent: ManagedProviderAgent) => void;
  restartIdle: (backendId: string, agent: ManagedProviderAgent) => Promise<AgentProviderRestartResult | null>;
  stopConversationRuntime: (backendId: string, conversationId: string) => Promise<void>;
  matchingConversationIds: (backendId: string, agent: ManagedProviderAgent) => string[];
  activeConversation: (backendId: string, agent: ManagedProviderAgent) => ActiveConversationForRestart | null;
  clearWarm: (backendId: string, conversationIds: readonly string[]) => void;
  warm: (backendId: string, conversationId: string, linkEpoch: number) => void;
  notify: (notice: AccountsNotice) => void;
  warn?: (message: string, error: unknown) => void;
};

function isNotFoundError(error: unknown): boolean {
  const details = error instanceof ConnectionError ? error.technicalDetails : '';
  const message = error instanceof Error ? error.message : '';
  return details.includes('HTTP 404') || details.includes('NOT_FOUND') || message.includes('404');
}

/**
 * Refreshes discovered models and restarts idle resident connections for
 * `agent` on `backendId` after leaving its account settings with saved edits
 * (the desktop's `refreshAfterAgentProviderChange`).
 */
export async function refreshAfterAgentProviderChange(
  backendId: string,
  agent: ManagedProviderAgent,
  deps: RestartAgentProviderDeps,
): Promise<AgentProviderRestartResult | null> {
  deps.invalidateModels(backendId, agent);
  let result: AgentProviderRestartResult | null = null;
  try {
    result = await deps.restartIdle(backendId, agent);
  } catch (error) {
    if (!isNotFoundError(error)) {
      (deps.warn ?? console.warn)(`${agent} restart-idle failed`, error);
      return null;
    }
    // Older backends without `/restart-idle`: stop the open conversation's
    // runtime when it is idle and supports `conversation.runtime.stop`.
    const current = deps.activeConversation(backendId, agent);
    if (current && !current.ephemeral && !current.busy && current.runtimeStop) {
      try {
        await deps.stopConversationRuntime(backendId, current.conversationId);
        result = { restarted: true, stoppedCount: 1, skippedBusy: false };
      } catch (stopError) {
        (deps.warn ?? console.warn)(`${agent} fallback runtime.stop failed`, stopError);
      }
    }
  }
  const matchingIds = deps.matchingConversationIds(backendId, agent);
  deps.clearWarm(backendId, matchingIds);
  const active = deps.activeConversation(backendId, agent);
  if (active && !active.archived && !active.ephemeral && !active.busy && !active.regionBlocked && (result?.restarted || !result?.skippedBusy)) {
    deps.warm(backendId, active.conversationId, active.linkEpoch);
  }
  const agentName = providerDisplayName(agent);
  if (result?.restarted) deps.notify({ status: 'success', title: t('ap.restarted', { agent: agentName }) });
  else if (result?.skippedBusy) deps.notify({ status: 'default', title: t('ap.restartSkippedBusy', { agent: agentName }) });
  return result;
}
