import { isNotFoundError } from '@todex/protocol/ssh';
import type {
  AgentCallingApproval,
  AgentCallingChildPermission,
  AgentCallingSettings,
  AgentCallingUpdate,
  AgentScope,
  ApiKeyCreated,
  ApiKeyCreateRequest,
  ApiKeyScopes,
  ApiKeySummary,
  ApiListenerUpdate,
  ProviderDescriptor,
  ProviderKind,
  V2ApiClient,
} from '@todex/protocol/v2';
import { t } from '../i18n';
import { createStore, type Store } from './store';

/*
 * Settings → Agent Calling for one backend, ported from the desktop's
 * `components/AgentCallingSettings.tsx` (load, the saves, 404 as "backend too
 * old"), `agentCalling/AgentScopeSettings.tsx` (scope edits),
 * `agentCalling/ApiKeysSection.tsx` (the key list) and
 * `agentCalling/ApiKeyFormModal.tsx` (the key form's rules). Every setting
 * saves at once except the listener port, which saves with its button.
 */

export const APPROVALS: readonly AgentCallingApproval[] = ['ask', 'auto-approve', 'reject'];
export const APPROVAL_LABELS = {
  ask: 'agentCalling.approvalAsk',
  'auto-approve': 'agentCalling.approvalAuto',
  reject: 'agentCalling.approvalReject',
} as const satisfies Record<AgentCallingApproval, string>;

export const CHILD_PERMISSIONS: readonly AgentCallingChildPermission[] = ['full-access', 'inherit'];
export const CHILD_PERMISSION_LABELS = {
  'full-access': 'agentCalling.childPermissionFullAccess',
  inherit: 'agentCalling.childPermissionInherit',
} as const satisfies Record<AgentCallingChildPermission, string>;

// ---- Scope (the desktop's `AgentScopeSettings`) ----------------------------

/** Whether `agent` may be called under `scope`. */
export function scopeAllowsAgent(scope: AgentScope, agent: ProviderKind): boolean {
  return scope.agents === null || scope.agents.includes(agent);
}

/** Agents listed: the available ones, plus any allowed agent the backend no longer offers, so it can still be turned off. */
export function listedAgents(providers: readonly ProviderDescriptor[], scope: AgentScope): ProviderDescriptor[] {
  return providers.filter((provider) => provider.available || scope.agents?.includes(provider.id));
}

/** "Allow every agent" on (`null`) or off (every available agent, explicitly). */
export function scopeWithAllAgents(scope: AgentScope, listed: readonly ProviderDescriptor[], all: boolean): AgentScope {
  return { ...scope, agents: all ? null : listed.filter((provider) => provider.available).map((provider) => provider.id) };
}

export function scopeWithAgent(scope: AgentScope, listed: readonly ProviderDescriptor[], agent: ProviderKind, allowed: boolean): AgentScope {
  const current = scope.agents ?? listed.map((provider) => provider.id);
  const agents = allowed ? [...new Set([...current, agent])] : current.filter((id) => id !== agent);
  return { ...scope, agents };
}

/**
 * All of an agent's models, or only selected ones starting from its default
 * (or first) model: an empty list is rejected. `null` when it has no model to
 * start from.
 */
export function scopeWithModelMode(scope: AgentScope, provider: ProviderDescriptor, mode: 'all' | 'some'): AgentScope | null {
  const models = { ...scope.models };
  if (mode === 'all') {
    delete models[provider.id];
  } else {
    const first = provider.models.find((model) => model.isDefault) ?? provider.models[0];
    if (!first) return null;
    models[provider.id] = [first.id];
  }
  return { ...scope, models };
}

/** One model on or off; `null` when that would leave the list empty. */
export function scopeWithModel(scope: AgentScope, agent: ProviderKind, model: string, allowed: boolean): AgentScope | null {
  const current = scope.models[agent] ?? [];
  const next = allowed ? [...new Set([...current, model])] : current.filter((id) => id !== model);
  if (!next.length) return null;
  return { ...scope, models: { ...scope.models, [agent]: next } };
}

/** The models offered for an agent: the known ones, then saved ones the backend no longer reports (still checked). */
export function scopeModelChoices(provider: ProviderDescriptor, limited: readonly string[] | undefined): { id: string; label: string }[] {
  return [
    ...provider.models.map((model) => ({ id: model.id, label: model.displayName || model.id })),
    ...(limited ?? []).filter((id) => !provider.models.some((model) => model.id === id)).map((id) => ({ id, label: id })),
  ];
}

// ---- Listener port ---------------------------------------------------------

/** The port field as a port number, or `undefined` when it is not 1–65535. */
export function parsePort(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const port = Number(trimmed);
  return port >= 1 && port <= 65535 ? port : undefined;
}

// ---- API key form (the desktop's `ApiKeyFormModal`) ------------------------

export const KEY_NAME_MAX = 100;
export const KEY_WORKSPACES_MAX = 64;
const DAY_MS = 24 * 60 * 60 * 1000;

export type KeyExpiry = 'keep' | 'never' | '7' | '30' | '90' | '365';
export const KEY_EXPIRY_DAYS: readonly KeyExpiry[] = ['7', '30', '90', '365'];

export type ApiKeyForm = {
  name: string;
  agentMode: 'all' | 'some';
  agents: ProviderKind[];
  workspaceMode: 'all' | 'some';
  /** One path per line. */
  workspaceText: string;
  approval: AgentCallingApproval;
  expiry: KeyExpiry;
};

/** What the form submits: a create request, or the full update of an edit. */
export type ApiKeyFormValues = Required<Pick<ApiKeyCreateRequest, 'name' | 'scopes' | 'approval'>> & {
  /** Absent: keep the current expiry (edit only). */
  expiresAt?: number | null;
};

/** A new key's form, or an existing key's. */
export function apiKeyForm(key?: ApiKeySummary): ApiKeyForm {
  return {
    name: key?.name ?? '',
    agentMode: key?.scopes.agents ? 'some' : 'all',
    agents: key?.scopes.agents ?? [],
    workspaceMode: key?.scopes.workspaces ? 'some' : 'all',
    workspaceText: (key?.scopes.workspaces ?? []).join('\n'),
    approval: key?.approval ?? 'ask',
    expiry: key ? (key.expiresAt ? 'keep' : 'never') : 'never',
  };
}

/** Absolute POSIX or Windows path. */
export function isAbsolutePath(path: string): boolean {
  return /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(path);
}

export function formWorkspaces(form: ApiKeyForm): string[] {
  return form.workspaceText.split('\n').map((line) => line.trim()).filter(Boolean);
}

export type ApiKeyFormErrors = { name?: string; agents?: string; workspaces?: string };

export function apiKeyFormErrors(form: ApiKeyForm): ApiKeyFormErrors {
  const name = form.name.trim();
  const workspaces = formWorkspaces(form);
  const errors: ApiKeyFormErrors = {};
  if (!name) errors.name = t('agentCalling.keyNameRequired');
  else if (name.length > KEY_NAME_MAX) errors.name = t('agentCalling.keyNameTooLong', { max: KEY_NAME_MAX });
  if (form.agentMode === 'some' && !form.agents.length) errors.agents = t('agentCalling.keyAgentsRequired');
  if (form.workspaceMode === 'some') {
    if (!workspaces.length || workspaces.length > KEY_WORKSPACES_MAX) errors.workspaces = t('agentCalling.keyWorkspacesCount', { max: KEY_WORKSPACES_MAX });
    else if (workspaces.some((path) => !isAbsolutePath(path))) errors.workspaces = t('agentCalling.keyWorkspacesAbsolute');
  }
  return errors;
}

export function apiKeyFormValues(form: ApiKeyForm, now = Date.now()): ApiKeyFormValues {
  const scopes: ApiKeyScopes = {
    ...(form.agentMode === 'some' ? { agents: form.agents } : {}),
    ...(form.workspaceMode === 'some' ? { workspaces: formWorkspaces(form) } : {}),
  };
  return {
    name: form.name.trim(),
    scopes,
    approval: form.approval,
    ...(form.expiry === 'keep' ? {} : { expiresAt: form.expiry === 'never' ? null : now + Number(form.expiry) * DAY_MS }),
  };
}

// ---- The page's state --------------------------------------------------------

export type AgentCallingApi = Pick<V2ApiClient,
  'getAgentCalling' | 'setAgentCalling' | 'setApiListener' | 'listApiKeys' | 'createApiKey' | 'updateApiKey' | 'revokeApiKey'>;

export type AgentCallingNotice = { status: 'danger'; title: string; description?: string };

export type AgentCallingState = {
  /** `undefined` while loading, `null` on a backend that predates Agent Calling (404). */
  settings?: AgentCallingSettings | null;
  /** Why the first read failed (a later failure keeps the last settings). */
  loadError?: string;
  /** `undefined` while loading. */
  keys?: ApiKeySummary[];
  saving: boolean;
};

const message = (error: unknown) => (error instanceof Error ? error.message : undefined);

export class AgentCalling {
  readonly state: Store<AgentCallingState> = createStore<AgentCallingState>({ saving: false });

  constructor(private readonly api: () => AgentCallingApi | null, private readonly notify: (notice: AgentCallingNotice) => void) {}

  async load(): Promise<void> {
    const api = this.api();
    if (!api) return;
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const settings = await api.getAgentCalling();
      this.state.set((state) => ({ ...state, settings }));
    } catch (error) {
      // A transient failure keeps the last known settings; only a backend
      // without Agent Calling clears them.
      if (isNotFoundError(error)) {
        this.state.set((state) => ({ ...state, settings: null }));
        return;
      }
      this.state.set((state) => ({ ...state, loadError: state.settings ? undefined : message(error) ?? t('agentCalling.saveFailed') }));
    }
    try {
      const { keys } = await api.listApiKeys();
      this.state.set((state) => ({ ...state, keys }));
    } catch {
      this.state.set((state) => ({ ...state, keys: state.keys ?? [] }));
    }
  }

  /** Scope and MCP settings; saved at once. */
  update(update: AgentCallingUpdate): Promise<boolean> {
    return this.save((api) => api.setAgentCalling(update));
  }

  /** The external API listener; saved to the backend config, effective after its restart. */
  setListener(update: ApiListenerUpdate): Promise<boolean> {
    return this.save((api) => api.setApiListener(update));
  }

  /**
   * Creates a key and lists it without its secret. The result holds the full
   * key, returned this once: the caller shows it and must not keep it.
   * Failures throw, for the form to show.
   */
  async createKey(values: ApiKeyFormValues): Promise<ApiKeyCreated> {
    const created = await this.client().createApiKey(values);
    const { key: _secret, ...summary } = created;
    this.state.set((state) => ({ ...state, keys: [summary, ...(state.keys ?? []).filter((item) => item.id !== created.id)] }));
    return created;
  }

  /** Failures throw, for the form to show. */
  async updateKey(id: string, values: ApiKeyFormValues): Promise<void> {
    const updated = await this.client().updateApiKey(id, values);
    this.state.set((state) => ({ ...state, keys: (state.keys ?? []).map((item) => (item.id === id ? updated : item)) }));
  }

  /** Revoked keys stay listed; whether it worked (a failure is notified). */
  async revokeKey(id: string, now = Date.now()): Promise<boolean> {
    try {
      await this.client().revokeApiKey(id);
      this.state.set((state) => ({
        ...state,
        keys: (state.keys ?? []).map((item) => (item.id === id ? { ...item, status: 'revoked', revokedAt: now } : item)),
      }));
      return true;
    } catch (error) {
      this.notify({ status: 'danger', title: t('agentCalling.keyRevokeFailed'), description: message(error) });
      return false;
    }
  }

  private async save(work: (api: AgentCallingApi) => Promise<AgentCallingSettings>): Promise<boolean> {
    const api = this.api();
    if (!api || this.state.get().saving) return false;
    this.state.set((state) => ({ ...state, saving: true }));
    try {
      const settings = await work(api);
      this.state.set((state) => ({ ...state, settings }));
      return true;
    } catch (error) {
      this.notify({ status: 'danger', title: t('agentCalling.saveFailed'), description: message(error) });
      return false;
    } finally {
      this.state.set((state) => ({ ...state, saving: false }));
    }
  }

  private client(): AgentCallingApi {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    return api;
  }
}
