import { providerDisplayName } from '@todex/protocol/v2';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import {
  capabilityRegistry,
  mcpConfigText,
  mcpCreateTarget,
  mcpEntries,
  mcpStatus,
  skillCreateTarget,
  skillEntries,
  skillStatus,
  type BackendCapabilities,
  type McpEntry,
  type ProviderChoice,
  type SkillEntry,
} from '../../session/capabilities';
import { useStore } from '../../session/store';
import { Dialog } from '../dialog';
import { Icon } from '../icon';
import { ListGroup } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Button, ButtonText } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Tag } from '../tag';
import { Text } from '../ui/text';
import type { PanelBackend } from './backend-scope';

/** A CLI page's agent, when the backend offers it; `common` for the shared page. */
export function capabilityChoice(backend: PanelBackend, page: string): ProviderChoice | undefined {
  if (page === 'common') return 'common';
  return backend.status.providers.find((item) => item.id === page && item.available)?.id;
}

/**
 * The picked backend's catalogs in its scratch workspace root (the desktop's
 * `useBackendCapabilities`), shared with the editors the page pushes.
 */
export function useBackendCapabilities(backend: PanelBackend): BackendCapabilities | null {
  const backendId = backend.profile?.id;
  const workspace = backend.status.version?.scratchWorkspaceRoot;
  const { api } = backend;
  return useMemo(() => (backendId ? capabilityRegistry.get(backendId, workspace, api) : null), [api, backendId, workspace]);
}

/** Where the page's editors live; `page` is the CLI page's provider, or `common`. */
type EditorParams = { target?: string; resourceId?: string; name?: string };
function skillEditor(page: string, params: EditorParams = {}) {
  router.push({ pathname: '/settings/cli/[provider]/skill', params: { provider: page, ...params } });
}
function mcpEditor(page: string, params: EditorParams = {}) {
  router.push({ pathname: '/settings/cli/[provider]/capability-mcp', params: { provider: page, ...params } });
}

type PendingDelete = { kind: 'skill'; entry: SkillEntry } | { kind: 'mcp'; entry: McpEntry };

/**
 * One agent's Skills and MCPs, or the shared ones (the desktop's
 * `CapabilitiesPanel` with a locked provider): status, SKILL.md and MCP
 * config previews, and the writes the backend allows. `page` is the CLI
 * page's provider id, or `common`.
 */
export function CapabilitiesPanel({ backend, page, choice }: { backend: PanelBackend; page: string; choice: ProviderChoice }) {
  const t = useT();
  const caps = useBackendCapabilities(backend);
  if (!caps) return null;
  if (!caps.workspacePath) return <Notice status="warning" description={t('cap.noScratchRoot')} />;
  return <CatalogView caps={caps} backend={backend} page={page} choice={choice} />;
}

function CatalogView({ caps, backend, page, choice }: { caps: BackendCapabilities; backend: PanelBackend; page: string; choice: ProviderChoice }) {
  const t = useT();
  const notify = useNotify();
  const state = useStore(caps.state);
  const [view, setView] = useState<'skills' | 'mcp'>('skills');
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { providers, epoch } = backend.status;
  const { open } = backend;
  const available = useMemo(() => providers.filter((item) => item.available).map((item) => item.id), [providers]);
  const shown = useMemo(() => (choice === 'common' ? available : [choice]), [available, choice]);

  useEffect(() => {
    if (open) caps.ensure(shown);
  }, [caps, open, epoch, shown]);

  const { catalogs } = state;
  const selected = shown.flatMap((id) => (catalogs[id] ? [catalogs[id]] : []));
  const loading = selected.some((item) => item.status === 'loading');
  const errors = [...new Set(selected.flatMap((item) => (item.error ? [item.error] : [])))].join('\n');
  const skills = skillEntries(choice, catalogs, available);
  const servers = mcpEntries(choice, catalogs, available);
  const canCreate = view === 'skills' ? skillCreateTarget(choice, catalogs, available) !== null : mcpCreateTarget(choice, catalogs) !== null;
  const refresh = () => { for (const id of shown) void caps.refresh(id); };
  const path = caps.workspacePath ?? '';
  const where = choice === 'common' ? t('cap.commonPath', { path }) : `${providerDisplayName(choice)} · ${path}`;

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    const name = pendingDelete.kind === 'skill' ? pendingDelete.entry.skill.name : pendingDelete.entry.server.name;
    try {
      if (pendingDelete.kind === 'skill') await caps.deleteSkill(pendingDelete.entry.provider, pendingDelete.entry.skill.resourceId);
      else await caps.deleteMcpServer(pendingDelete.entry.server.provider, pendingDelete.entry.server.resourceId);
      notify({ status: 'success', title: t('cap.deleted', { name }) });
      setPendingDelete(null);
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('cap.deleteFailed') });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <View className="gap-4">
      <View className="gap-1">
        <Text size="sm" className="font-mono text-muted-foreground" numberOfLines={2} selectable>{where}</Text>
        <Text size="sm" className="text-muted-foreground">{t('cliPage.capabilitiesBackend', { name: backend.profile?.name ?? '' })}</Text>
      </View>
      <View className="flex-row items-center gap-2">
        <Tabs value={view} onValueChange={(next) => setView(next === 'mcp' ? 'mcp' : 'skills')} className="flex-1">
          <TabsTrigger value="skills" className="flex-1"><TabsTriggerText>Skills</TabsTriggerText></TabsTrigger>
          <TabsTrigger value="mcp" className="flex-1"><TabsTriggerText>MCPs</TabsTriggerText></TabsTrigger>
        </Tabs>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.refresh')} isDisabled={loading} onPress={refresh}>
          <Icon name="refresh" size={18} className="text-foreground" />
        </Button>
      </View>
      {canCreate ? (
        <Button size="sm" variant="secondary" className="self-start" onPress={() => (view === 'skills' ? skillEditor(page) : mcpEditor(page))}>
          <Icon name="add" size={16} className="text-foreground" />
          <ButtonText>{view === 'skills' ? t('cap.newSkill') : t('cap.newMcp')}</ButtonText>
        </Button>
      ) : null}
      {errors ? <Notice status="danger" description={errors} /> : null}

      {loading ? (
        <View className="min-h-32 items-center justify-center gap-2">
          <Spinner accessibilityLabel={t('cap.loading')} />
          <Text size="sm" className="text-muted-foreground">{t('cap.loading')}</Text>
        </View>
      ) : view === 'skills' ? (
        skills.length ? (
          <ListGroup>
            {skills.map((entry) => (
              <SkillRow
                key={`${entry.provider}:${entry.skill.resourceId}:${entry.skill.name}`}
                caps={caps}
                entry={entry}
                onEdit={() => skillEditor(page, { target: entry.provider, resourceId: entry.skill.resourceId, name: entry.skill.name })}
                onDelete={() => setPendingDelete({ kind: 'skill', entry })}
              />
            ))}
          </ListGroup>
        ) : <Text size="sm" className="py-6 text-center text-muted-foreground">{t('cap.noSkills')}</Text>
      ) : servers.length ? (
        <ListGroup>
          {servers.map((entry) => (
            <McpRow
              key={`${entry.server.provider}:${entry.server.resourceId}:${entry.server.name}`}
              caps={caps}
              entry={entry}
              onEdit={() => mcpEditor(page, { target: entry.server.provider, resourceId: entry.server.resourceId, name: entry.server.name })}
              onDelete={() => setPendingDelete({ kind: 'mcp', entry })}
            />
          ))}
        </ListGroup>
      ) : <Text size="sm" className="py-6 text-center text-muted-foreground">{t('cap.noMcps')}</Text>}

      <Dialog
        isOpen={pendingDelete !== null}
        onClose={() => { if (!deleting) setPendingDelete(null); }}
        title={pendingDelete?.kind === 'skill' ? t('cap.deleteSkillTitle') : t('cap.deleteMcpTitle')}
        description={pendingDelete?.kind === 'skill'
          ? t('cap.deleteSkillBody', { name: pendingDelete.entry.skill.name })
          : pendingDelete ? t('cap.deleteMcpBody', {
            name: pendingDelete.entry.server.name,
            path: caps.config(pendingDelete.entry.server.provider, pendingDelete.entry.server.resourceId)?.path ?? pendingDelete.entry.server.source,
          }) : undefined}
        actions={(
          <>
            <Button variant="ghost" size="sm" isDisabled={deleting} onPress={() => setPendingDelete(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button variant="destructive" size="sm" isDisabled={deleting} onPress={() => { void confirmDelete(); }}><ButtonText>{t('common.delete')}</ButtonText></Button>
          </>
        )}
      />
    </View>
  );
}

/** An expandable row: name, status and source; expanded, its content and actions. */
function CapabilityRow({ icon, name, tag, status, meta, description, error, expanded, onToggle, children }: {
  icon: 'flash-outline' | 'server-outline';
  name: string;
  /** A short label after the name (a linked skill). */
  tag?: string;
  status: string;
  meta: string;
  description?: string;
  error?: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={name}
        onPress={onToggle}
        className="flex-row gap-3 px-4 py-3 active:bg-accent web:hover:bg-accent"
      >
        <View className="size-8 items-center justify-center rounded-lg bg-muted">
          <Icon name={icon} size={16} className="text-foreground" />
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <Text numberOfLines={1} className="min-w-0 shrink font-medium">{name}</Text>
            {tag ? <Tag>{tag}</Tag> : null}
            <View className="flex-1" />
            <Text size="sm" className="text-muted-foreground">{status}</Text>
            <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} className="text-muted-foreground" />
          </View>
          {description ? <Text size="sm" numberOfLines={expanded ? undefined : 2} className="text-muted-foreground">{description}</Text> : null}
          <Text size="xs" numberOfLines={1} className="text-muted-foreground">{meta}</Text>
          {error ? <Text size="sm" className="text-destructive">{error}</Text> : null}
        </View>
      </Pressable>
      {expanded ? <View className="gap-3 px-4 pb-4">{children}</View> : null}
    </View>
  );
}

/** Monospace, selectable text in a bordered box (the desktop's code block, without highlighting). */
function SourceText({ title, text, onCopy }: { title: string; text: string; onCopy?: () => void }) {
  const t = useT();
  return (
    <View className="gap-1.5 rounded-lg border border-border bg-background p-2.5">
      <View className="flex-row items-center gap-2">
        <Text size="xs" numberOfLines={1} className="min-w-0 flex-1 font-medium text-muted-foreground">{title}</Text>
        {onCopy ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('common.copy')} onPress={onCopy}>
            <Icon name="copy-outline" size={16} className="text-muted-foreground" />
          </Button>
        ) : null}
      </View>
      <Text size="xs" selectable className="font-mono text-foreground">{text}</Text>
    </View>
  );
}

function SkillRow({ caps, entry, onEdit, onDelete }: { caps: BackendCapabilities; entry: SkillEntry; onEdit: () => void; onDelete: () => void }) {
  const t = useT();
  const notify = useNotify();
  const { skill, provider, editable } = entry;
  const preview = useStore(caps.state, (state) => state.previews[`${provider}\n${skill.resourceId}`]);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (!next || preview !== undefined) return;
    setLoading(true);
    caps.loadPreview(provider, skill.resourceId)
      .catch((error: unknown) => notify({ status: 'danger', title: error instanceof Error ? error.message : t('cap.previewFailed') }))
      .finally(() => setLoading(false));
  };

  return (
    <CapabilityRow
      icon="flash-outline"
      name={skill.name}
      tag={skill.linked ? t('cap.linked') : undefined}
      status={t(skillStatus(skill))}
      meta={`${skill.scope} · ${skill.source}`}
      description={skill.description || undefined}
      error={skill.error}
      expanded={expanded}
      onToggle={toggle}
    >
      {loading ? (
        <View className="flex-row items-center gap-2 py-2">
          <Spinner size="small" />
          <Text size="sm" className="text-muted-foreground">{t('cap.loadingSkill')}</Text>
        </View>
      ) : preview ? (
        <SourceText title={t('cap.previewLabel')} text={preview.slice(0, 4000)} />
      ) : <Text size="sm" className="text-muted-foreground">{t('cap.noPreview')}</Text>}
      {editable ? (
        <View className="flex-row justify-end gap-2">
          <Button size="sm" variant="secondary" onPress={onDelete}>
            <Icon name="trash-outline" size={16} className="text-foreground" />
            <ButtonText>{t('common.delete')}</ButtonText>
          </Button>
          {/* A valid skill opens with its text, so it waits for the preview. */}
          <Button size="sm" variant="secondary" isDisabled={!preview && skill.valid} onPress={onEdit}>
            <Icon name="create-outline" size={16} className="text-foreground" />
            <ButtonText>{t('cap.edit')}</ButtonText>
          </Button>
        </View>
      ) : null}
    </CapabilityRow>
  );
}

function McpRow({ caps, entry, onEdit, onDelete }: { caps: BackendCapabilities; entry: McpEntry; onEdit: () => void; onDelete: () => void }) {
  const t = useT();
  const notify = useNotify();
  const { server, editable } = entry;
  const config = useStore(caps.state, (state) => state.configs[`${server.provider}\n${server.resourceId}`]);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (!next || config) return;
    setLoading(true);
    setFailed(false);
    caps.loadConfig(server.provider, server.resourceId)
      .catch((error: unknown) => {
        setFailed(true);
        notify({ status: 'danger', title: error instanceof Error ? error.message : t('cap.mcpConfigFailed') });
      })
      .finally(() => setLoading(false));
  };

  const text = config ? mcpConfigText(server.name, config) : '';
  return (
    <CapabilityRow
      icon="server-outline"
      name={server.name}
      status={t(mcpStatus(server))}
      meta={`${server.transport} · ${server.scope} · ${server.source}`}
      error={server.error}
      expanded={expanded}
      onToggle={toggle}
    >
      {loading ? (
        <View className="flex-row items-center gap-2 py-2">
          <Spinner size="small" />
          <Text size="sm" className="text-muted-foreground">{t('cap.loadingMcp')}</Text>
        </View>
      ) : config ? (
        <>
          <SourceText
            title={config.path || 'JSON'}
            text={text}
            onCopy={() => {
              Clipboard.setStringAsync(text).then(
                () => notify({ status: 'success', title: t('common.copied') }),
                (error: unknown) => notify({ status: 'danger', title: error instanceof Error ? error.message : t('cap.mcpConfigFailed') }),
              );
            }}
          />
          {config.format === 'native' ? <Text size="sm" className="text-muted-foreground">{t('cap.mcpNativeManaged')}</Text>
            : editable ? (
              <View className="flex-row justify-end gap-2">
                <Button size="sm" variant="secondary" onPress={onDelete}>
                  <Icon name="trash-outline" size={16} className="text-foreground" />
                  <ButtonText>{t('common.delete')}</ButtonText>
                </Button>
                <Button size="sm" variant="secondary" onPress={onEdit}>
                  <Icon name="create-outline" size={16} className="text-foreground" />
                  <ButtonText>{t('cap.edit')}</ButtonText>
                </Button>
              </View>
            ) : null}
        </>
      ) : failed ? <Text size="sm" className="text-muted-foreground">{t('cap.mcpConfigFailed')}</Text> : null}
    </CapabilityRow>
  );
}
