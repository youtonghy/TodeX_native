import type {
  CatalogScope,
  McpCatalog,
  McpServerCatalogDescriptor,
  McpServerConfig,
  ProviderKind,
  SkillCatalog,
  SkillCatalogDescriptor,
  V2ApiClient,
} from '@todex/protocol/v2';
import { t, type MessageKey } from '../i18n';
import { createStore, type Store } from './store';

/*
 * A backend's Skills and MCPs as CLI management shows them, ported from the
 * desktop: the reads and writes are `session/useBackendCapabilities.ts`
 * (another backend's catalog, read in its scratch workspace root, so the
 * user-level entries without any project's), the lists, filters and write
 * gating `screens/CapabilitiesPanel.tsx`, the editors' checks
 * `screens/CapabilityEditor.tsx`. Attaching a skill to a conversation is
 * not part of this page.
 */

export type CapabilityApi = Pick<
  V2ApiClient,
  | 'listSkillCatalog'
  | 'listMcpCatalog'
  | 'getSkillResource'
  | 'createSkill'
  | 'updateSkill'
  | 'deleteSkill'
  | 'getMcpServerConfig'
  | 'createMcpServer'
  | 'updateMcpServer'
  | 'deleteMcpServer'
>;

export type CatalogState = {
  status: 'loading' | 'ready' | 'error';
  skills?: SkillCatalog;
  mcp?: McpCatalog;
  error?: string;
};

/** One agent's catalog, or `common`: the shared entries every agent reads. */
export type ProviderChoice = ProviderKind | 'common';

export type CapabilitiesState = {
  catalogs: Partial<Record<ProviderKind, CatalogState>>;
  /** SKILL.md text per provider and resource id, once read. */
  previews: Record<string, string>;
  /** MCP entries as declared, per provider and resource id, once read. */
  configs: Record<string, McpServerConfig>;
};

const entryKey = (provider: ProviderKind, resourceId: string) => `${provider}\n${resourceId}`;

/** Shared folders and files (`shared-user`, a common `.mcp.json`) every agent reads. */
export function isCommonSource(source: string): boolean {
  const lower = source.toLowerCase();
  return lower.includes('shared') || lower.includes('common');
}

export type SkillEntry = { skill: SkillCatalogDescriptor; provider: ProviderKind; editable: boolean };
export type McpEntry = { server: McpServerCatalogDescriptor; editable: boolean };

/** The catalogs a choice shows: every available agent's for `common`, else that agent's. */
function selected(choice: ProviderChoice, catalogs: CapabilitiesState['catalogs'], available: readonly ProviderKind[]): CatalogState[] {
  if (choice !== 'common') return catalogs[choice] ? [catalogs[choice]] : [];
  return available.flatMap((provider) => {
    const catalog = catalogs[provider];
    return catalog ? [catalog] : [];
  });
}

/**
 * The skills listed. Resource ids are provider-scoped, so the shared view
 * folds one shared skill across agents by name and source and leaves out
 * every agent's own.
 */
export function skillEntries(choice: ProviderChoice, catalogs: CapabilitiesState['catalogs'], available: readonly ProviderKind[]): SkillEntry[] {
  const items = selected(choice, catalogs, available).flatMap((catalog) => {
    const skills = catalog.skills;
    if (!skills) return [];
    // A skill installed as a symlink is read-only (the desktop's rule): edits
    // would land in the copy the link points at.
    return skills.skills.map((skill) => ({ skill, provider: skills.provider, editable: Boolean(skills.editable) && !skill.linked }));
  });
  const keyOf = (item: SkillEntry) => (choice === 'common' ? `${item.skill.name}:${item.skill.source}` : `${item.skill.resourceId}:${item.skill.name}`);
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return choice !== 'common' || isCommonSource(item.skill.source);
  });
}

/** The MCP servers listed; the shared view keeps shared sources, once per name and source. */
export function mcpEntries(choice: ProviderChoice, catalogs: CapabilitiesState['catalogs'], available: readonly ProviderKind[]): McpEntry[] {
  const items = selected(choice, catalogs, available).flatMap((catalog) => {
    const mcp = catalog.mcp;
    if (!mcp) return [];
    return mcp.servers.map((server) => ({ server, editable: Boolean(mcp.editable) }));
  });
  if (choice !== 'common') return items;
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!isCommonSource(item.server.source)) return false;
    const key = `${item.server.name}:${item.server.source}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Where a new skill can go: the agent's own creatable sources, or in the
 * shared view the shared ones, through the first agent that can write them.
 */
export function skillCreateTarget(
  choice: ProviderChoice,
  catalogs: CapabilitiesState['catalogs'],
  available: readonly ProviderKind[],
): { provider: ProviderKind; sources: string[] } | null {
  for (const catalog of selected(choice, catalogs, available)) {
    const sources = (catalog.skills?.creatableSources ?? []).filter((source) => choice !== 'common' || isCommonSource(source));
    if (catalog.skills && sources.length) return { provider: catalog.skills.provider, sources };
  }
  return null;
}

/** Where a new MCP entry can go; none in the shared view (each agent keeps its own MCP file). */
export function mcpCreateTarget(choice: ProviderChoice, catalogs: CapabilitiesState['catalogs']): { provider: ProviderKind; scopes: CatalogScope[] } | null {
  if (choice === 'common') return null;
  const scopes = catalogs[choice]?.mcp?.creatableScopes ?? [];
  return scopes.length ? { provider: choice, scopes } : null;
}

export function skillStatus(skill: SkillCatalogDescriptor): MessageKey {
  if (skill.active && skill.valid) return 'cap.statusActive';
  if (skill.shadowedBy) return 'cap.statusShadowed';
  return skill.valid ? 'cap.statusInactive' : 'cap.statusInvalid';
}

export function mcpStatus(server: McpServerCatalogDescriptor): MessageKey {
  if (server.enabled && server.active) return 'cap.statusActive';
  if (server.shadowedBy) return 'cap.statusShadowed';
  return server.enabled ? 'cap.statusAvailable' : 'cap.statusDisabled';
}

export function skillSourceLabel(source: string): string {
  switch (source) {
    case 'shared-user': return t('cap.sourceSharedUser');
    case 'shared-project': return t('cap.sourceSharedProject');
    case 'provider-user': return t('cap.sourceProviderUser');
    case 'provider-project': return t('cap.sourceProviderProject');
    default: return source;
  }
}

export const SKILL_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;
export const MCP_TEMPLATE = '{\n  "command": "npx",\n  "args": []\n}';

export function skillTemplate(name: string): string {
  return `---\nname: ${name}\ndescription: \n---\n\n`;
}

/** SKILL.md must open with YAML front matter. */
export const skillContentValid = (content: string) => content.trimStart().startsWith('---');

/** An MCP entry's config: a JSON object, else null. */
export function parseMcpConfig(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
  } catch {
    return null;
  }
}

/** The entry as its config file declares it, for the preview. */
export const mcpConfigText = (name: string, config: McpServerConfig) => JSON.stringify({ [name]: config.config }, null, 2);

/**
 * One backend's catalogs in one workspace (its scratch root). Each agent's
 * catalog is read once; a write reloads every catalog already read, since
 * shared skill folders and files such as `.mcp.json` belong to several
 * agents. A read that lands after `dispose` is dropped.
 */
export class BackendCapabilities {
  readonly state: Store<CapabilitiesState> = createStore<CapabilitiesState>({ catalogs: {}, previews: {}, configs: {} });
  private disposed = false;

  constructor(
    private readonly api: () => CapabilityApi | null,
    /** The scratch workspace root; undefined when the backend does not report one. */
    readonly workspacePath: string | undefined,
  ) {}

  /** Reads the catalogs not read yet (or that failed). */
  ensure(providers: readonly ProviderKind[]): void {
    for (const provider of providers) {
      const status = this.state.get().catalogs[provider]?.status;
      if (status !== 'loading' && status !== 'ready') void this.refresh(provider);
    }
  }

  async refresh(provider: ProviderKind): Promise<void> {
    const api = this.api();
    const path = this.workspacePath;
    if (!api || !path) return;
    this.setCatalog(provider, (current) => ({ ...current, status: 'loading', error: undefined }));
    try {
      const [skills, mcp] = await Promise.all([api.listSkillCatalog(provider, path), api.listMcpCatalog(provider, path)]);
      this.setCatalog(provider, () => ({ status: 'ready', skills, mcp }));
    } catch (error) {
      this.setCatalog(provider, (current) => ({ ...current, status: 'error', error: error instanceof Error ? error.message : t('sess.catalogReadFailed') }));
    }
  }

  preview(provider: ProviderKind, resourceId: string): string | undefined {
    return this.state.get().previews[entryKey(provider, resourceId)];
  }

  config(provider: ProviderKind, resourceId: string): McpServerConfig | undefined {
    return this.state.get().configs[entryKey(provider, resourceId)];
  }

  /** Reads a skill's SKILL.md; throws on failure. */
  async loadPreview(provider: ProviderKind, resourceId: string): Promise<string> {
    const { api, path } = this.require();
    const { content } = await api.getSkillResource(provider, path, resourceId);
    this.patch({ previews: { ...this.state.get().previews, [entryKey(provider, resourceId)]: content } });
    return content;
  }

  /** Reads an MCP entry as declared (credentials included); throws on failure. */
  async loadConfig(provider: ProviderKind, resourceId: string): Promise<McpServerConfig> {
    const { api, path } = this.require();
    const config = await api.getMcpServerConfig(provider, path, resourceId);
    this.keepConfig(provider, resourceId, config);
    return config;
  }

  createSkill(provider: ProviderKind, input: { source: string; name: string; content: string }): Promise<SkillCatalogDescriptor> {
    return this.mutate(provider, (api, path) => api.createSkill(provider, path, input));
  }

  async updateSkill(provider: ProviderKind, resourceId: string, content: string): Promise<SkillCatalogDescriptor> {
    const saved = await this.mutate(provider, (api, path) => api.updateSkill(provider, path, resourceId, content));
    this.patch({ previews: { ...this.state.get().previews, [entryKey(provider, resourceId)]: content } });
    return saved;
  }

  async deleteSkill(provider: ProviderKind, resourceId: string): Promise<void> {
    await this.mutate(provider, (api, path) => api.deleteSkill(provider, path, resourceId));
  }

  async createMcpServer(provider: ProviderKind, input: { scope: CatalogScope; name: string; config: Record<string, unknown> }): Promise<McpServerConfig> {
    const saved = await this.mutate(provider, (api, path) => api.createMcpServer(provider, path, input));
    this.keepConfig(provider, saved.descriptor.resourceId, saved);
    return saved;
  }

  async updateMcpServer(provider: ProviderKind, resourceId: string, input: { name: string; config: Record<string, unknown> }): Promise<McpServerConfig> {
    const saved = await this.mutate(provider, (api, path) => api.updateMcpServer(provider, path, resourceId, input));
    this.keepConfig(provider, saved.descriptor.resourceId, saved);
    return saved;
  }

  async deleteMcpServer(provider: ProviderKind, resourceId: string): Promise<void> {
    await this.mutate(provider, (api, path) => api.deleteMcpServer(provider, path, resourceId));
  }

  dispose(): void {
    this.disposed = true;
  }

  private require(): { api: CapabilityApi; path: string } {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    if (!this.workspacePath) throw new Error(t('cap.noScratchRoot'));
    return { api, path: this.workspacePath };
  }

  private async mutate<T>(provider: ProviderKind, write: (api: CapabilityApi, path: string) => Promise<T>): Promise<T> {
    const { api, path } = this.require();
    const result = await write(api, path);
    const loaded = Object.keys(this.state.get().catalogs).filter((kind): kind is ProviderKind => kind !== provider);
    await Promise.all([provider, ...loaded].map((kind) => this.refresh(kind)));
    return result;
  }

  private keepConfig(provider: ProviderKind, resourceId: string, config: McpServerConfig): void {
    this.patch({ configs: { ...this.state.get().configs, [entryKey(provider, resourceId)]: config } });
  }

  private setCatalog(provider: ProviderKind, update: (current: CatalogState) => CatalogState): void {
    if (this.disposed) return;
    this.state.set((state) => ({ ...state, catalogs: { ...state.catalogs, [provider]: update(state.catalogs[provider] ?? { status: 'loading' }) } }));
  }

  private patch(patch: Partial<CapabilitiesState>): void {
    if (this.disposed) return;
    this.state.set((state) => ({ ...state, ...patch }));
  }
}

/**
 * The catalogs a CLI page and the editors it pushes share: one per backend
 * and workspace, so an editor's write reloads the list the page shows.
 */
export class CapabilityRegistry {
  private readonly entries = new Map<string, BackendCapabilities>();

  get(backendId: string, workspacePath: string | undefined, api: () => CapabilityApi | null): BackendCapabilities {
    const key = `${backendId}\n${workspacePath ?? ''}`;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = new BackendCapabilities(api, workspacePath);
      this.entries.set(key, entry);
    }
    return entry;
  }

}

export const capabilityRegistry = new CapabilityRegistry();
