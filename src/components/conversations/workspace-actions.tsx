import { WORKSPACE_TAGS_MAX, collectWorkspaceTags, groupWorkspaceEntries, normalizeWorkspaceTags, type WorkspaceRecord } from '@todex/protocol/todex';
import { router } from 'expo-router';
import { useMemo, useState, type ComponentProps } from 'react';
import { Pressable, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { workspaceEditor } from '../../session';
import { sidebarOrder, type LayoutChange } from '../../session/workspaces';
import { useBackendConversations } from '../../session/useConversations';
import { sidebarTree } from '../../session/sidebar';
import { foldKey } from '../../session/sidebarTree';
import { useStore } from '../../session/store';
import { Button } from '@todex/beui/beui/components/button';
import { BottomSheet, BottomSheetTextInput, BottomSheetTitle } from '../bottom-sheet';
import { Icon } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { useNotify } from '../notify';
import { Text } from '../text';

/** What a long press in the tree opened: a workspace's menu or a group's. */
export type WorkspaceMenuTarget =
  | { kind: 'workspace'; backendId: string; workspaceId: string }
  /** The merged list's groups may span backends: a group change goes to each (the desktop updates each member on its backend). */
  | { kind: 'group'; backendIds: string[]; groupId: string };

type Mode = 'menu' | 'tags' | 'move' | 'groupWith' | 'rename' | 'delete';
type Row = { mode: Mode | 'edit' | 'leave' | 'ungroup' | 'pin'; label: MessageKey; icon: ComponentProps<typeof Icon>['name']; danger?: boolean };

/**
 * The workspace and group menus of the conversation tree (the desktop
 * sidebar's context menus): pin, edit, tags, group changes and delete for a
 * workspace; rename, tags and ungroup for a group. Each step shows in the
 * same sheet, and every change goes through `workspaceEditor`.
 */
export function WorkspaceActionsSheet({ target, onClose }: { target: WorkspaceMenuTarget | null; onClose: () => void }) {
  return target ? <ActionsSheet key={target.kind === 'workspace' ? target.workspaceId : target.groupId} target={target} onClose={onClose} /> : null;
}

function ActionsSheet({ target, onClose }: { target: WorkspaceMenuTarget; onClose: () => void }) {
  const t = useT();
  const notify = useNotify();
  // A workspace's own backend; for a group, the first that holds it (its name and tags read from there).
  const backendId = target.kind === 'workspace' ? target.backendId : target.backendIds[0] ?? '';
  const data = useBackendConversations(backendId);
  const records = useMemo(() => data.workspaces.flatMap((item) => (item.record ? [item.record] : [])), [data.workspaces]);
  const entries = useMemo(() => groupWorkspaceEntries(sidebarOrder(records)), [records]);
  const workspace = target.kind === 'workspace' ? records.find((record) => record.id === target.workspaceId) : undefined;
  const group = entries.find((entry) => entry.kind === 'group' && entry.id === (target.kind === 'group' ? target.groupId : workspace?.groupId));
  const groups = entries.flatMap((entry) => (entry.kind === 'group' && entry.id !== workspace?.groupId ? [entry] : []));
  const lone = entries.flatMap((entry) => (entry.kind === 'workspace' && entry.workspace.id !== workspace?.id ? [entry.workspace] : []));
  const pinned = useStore(sidebarTree.state, (state) => target.kind === 'workspace' && state.pinnedWorkspaces.includes(foldKey(target.backendId, target.workspaceId)));
  const [mode, setMode] = useState<Mode>('menu');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState(group?.kind === 'group' ? group.name : '');
  const [tags, setTags] = useState<string[]>(() => (target.kind === 'workspace' ? workspace?.tags ?? [] : group?.kind === 'group' ? group.tags : []));
  const [draft, setDraft] = useState('');

  const run = (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    work().then(onClose, (failure: unknown) => {
      const message = failure instanceof Error ? failure.message : String(failure);
      // Inside a step the message stays with it; from the menu it is a toast.
      if (mode === 'menu') notify({ status: 'danger', title: message });
      else setError(message);
    }).finally(() => setBusy(false));
  };
  // In turn rather than at once, so a failure stops before the next backend.
  const layoutEach = async (change: LayoutChange) => {
    for (const id of target.kind === 'workspace' ? [target.backendId] : target.backendIds) await workspaceEditor.layout(id, change);
  };
  const layout = (change: LayoutChange) => run(() => layoutEach(change));

  if (target.kind === 'workspace' && !workspace) return null;
  const title = target.kind === 'workspace' ? workspace?.name ?? '' : group?.kind === 'group' ? group.name || t('sidebar.newGroupName') : '';

  const pinKey = target.kind === 'workspace' ? foldKey(target.backendId, target.workspaceId) : '';
  const rows: Row[] = target.kind === 'workspace' ? [
    { mode: 'pin', label: pinned ? 'sidebar.unpin' : 'sidebar.pin', icon: pinned ? 'pin' : 'pin-outline' },
    { mode: 'edit', label: 'sidebar.edit', icon: 'create-outline' },
    { mode: 'tags', label: 'sidebar.editTags', icon: 'pricetag-outline' },
    ...(groups.length ? [{ mode: 'move' as const, label: 'sidebar.moveToGroup' as const, icon: 'folder-open-outline' as const }] : []),
    ...(lone.length ? [{ mode: 'groupWith' as const, label: 'workspace.groupWith' as const, icon: 'folder-outline' as const }] : []),
    ...(workspace?.groupId ? [{ mode: 'leave' as const, label: 'sidebar.removeFromGroup' as const, icon: 'remove' as const }] : []),
    { mode: 'delete', label: 'common.delete', icon: 'trash-outline', danger: true },
  ] : [
    { mode: 'rename', label: 'sidebar.renameGroup', icon: 'create-outline' },
    { mode: 'tags', label: 'sidebar.editGroupTags', icon: 'pricetag-outline' },
    { mode: 'ungroup', label: 'sidebar.ungroup', icon: 'folder-open-outline', danger: true },
  ];

  const choose = (row: Row) => {
    setError('');
    if (row.mode === 'pin') {
      // Per device, as the desktop's sidebar pins.
      sidebarTree.togglePinnedWorkspace(pinKey);
      onClose();
    } else if (row.mode === 'edit') {
      onClose();
      router.push({ pathname: '/workspaces/edit', params: { backendId, workspaceId: target.kind === 'workspace' ? target.workspaceId : '' } });
    } else if (row.mode === 'leave' && target.kind === 'workspace') {
      layout({ kind: 'leave', workspaceId: target.workspaceId });
    } else if (row.mode === 'ungroup' && target.kind === 'group') {
      layout({ kind: 'ungroup', groupId: target.groupId });
    } else if (row.mode !== 'leave' && row.mode !== 'ungroup') {
      setMode(row.mode);
    }
  };

  const addTag = () => {
    const next = normalizeWorkspaceTags([...tags, draft]) ?? [];
    setTags(next);
    setDraft('');
  };
  const saveTags = (final: string[]) => run(() => (target.kind === 'workspace'
    ? workspaceEditor.update(target.backendId, target.workspaceId, { tags: final })
    : layoutEach({ kind: 'groupTags', groupId: target.groupId, tags: final })));
  const suggestions = collectWorkspaceTags(records).filter((tag) => !tags.some((item) => item.toLowerCase() === tag.toLowerCase()));

  return (
    <BottomSheet isOpen onOpenChange={(open) => { if (!open) onClose(); }}>
      <BottomSheetTitle className="mb-1" numberOfLines={1}>{title}</BottomSheetTitle>
      {error ? <Text size="sm" className="text-destructive">{error}</Text> : null}

      {mode === 'menu' ? (
        <ListGroup>
          {rows.map((row) => (
            <ListGroupItem
              key={row.mode}
              onPress={() => choose(row)}
              disabled={busy}
              prefix={<Icon name={row.icon} size={18} className={row.danger ? 'text-destructive' : 'text-foreground'} />}
              title={t(row.label)}
              titleClassName={row.danger ? 'text-destructive' : undefined}
            />
          ))}
        </ListGroup>
      ) : null}

      {mode === 'tags' ? (
        <View className="gap-3">
          <BottomSheetTextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t('sidebar.tagsLabel')}
            accessibilityLabel={t('sidebar.tagsLabel')}
            editable={tags.length < WORKSPACE_TAGS_MAX}
            returnKeyType="done"
            submitBehavior="submit"
            onSubmitEditing={addTag}
            autoFocus
          />
          {tags.length >= WORKSPACE_TAGS_MAX ? <Text size="xs" className="text-muted">{t('sidebar.tagsLimit', { n: WORKSPACE_TAGS_MAX })}</Text> : null}
          {tags.length ? (
            <View className="flex-row flex-wrap gap-1.5">
              {tags.map((tag) => (
                <TagChip key={tag} label={tag} accessibilityLabel={t('chat.removeAttachment', { name: tag })} icon="close" onPress={() => setTags(tags.filter((item) => item !== tag))} />
              ))}
            </View>
          ) : <Text size="sm" className="text-muted">{t('sidebar.tagsEmpty')}</Text>}
          {suggestions.length && tags.length < WORKSPACE_TAGS_MAX ? (
            <View className="gap-1.5">
              <Text size="xs" className="font-medium text-muted">{t('sidebar.tagsSuggestions')}</Text>
              <View className="flex-row flex-wrap gap-1.5">
                {suggestions.map((tag) => (
                  <TagChip key={tag} label={tag} icon="add" onPress={() => setTags(normalizeWorkspaceTags([...tags, tag]) ?? tags)} />
                ))}
              </View>
            </View>
          ) : null}
          <StepActions
            busy={busy}
            onBack={() => setMode('menu')}
            confirm={t('common.save')}
            // A tag typed but not added yet goes with the save.
            onConfirm={() => saveTags(draft.trim() ? normalizeWorkspaceTags([...tags, draft]) ?? tags : tags)}
          />
        </View>
      ) : null}

      {mode === 'move' || mode === 'groupWith' ? (
        <View className="gap-3">
          <ListGroup>
            {mode === 'move' ? groups.map((item) => (
              <ListGroupItem
                truncate
                key={item.id}
                disabled={busy || target.kind !== 'workspace'}
                prefix={<Icon name="folder-outline" size={18} className="text-muted" />}
                title={item.name || t('sidebar.newGroupName')}
                onPress={() => { if (target.kind === 'workspace') layout({ kind: 'move', workspaceId: target.workspaceId, groupId: item.id }); }}
              />
            )) : lone.map((item: WorkspaceRecord) => (
              <ListGroupItem
                truncate
                key={item.id}
                disabled={busy || target.kind !== 'workspace'}
                prefix={<Icon name="folder-outline" size={18} className="text-muted" />}
                title={item.name}
                description={item.path}
                onPress={() => { if (target.kind === 'workspace') layout({ kind: 'groupWith', workspaceId: target.workspaceId, otherId: item.id }); }}
              />
            ))}
          </ListGroup>
          <Button size="sm" variant="ghost" className="self-start" onPress={() => setMode('menu')}>{t('common.cancel')}</Button>
        </View>
      ) : null}

      {mode === 'rename' && target.kind === 'group' ? (
        <View className="gap-3">
          <BottomSheetTextInput value={name} onChangeText={setName} placeholder={t('sidebar.groupNameLabel')} accessibilityLabel={t('sidebar.groupNameLabel')} maxLength={64} autoFocus />
          <StepActions busy={busy} disabled={!name.trim()} onBack={() => setMode('menu')} confirm={t('common.save')} onConfirm={() => layout({ kind: 'renameGroup', groupId: target.groupId, name })} />
        </View>
      ) : null}

      {mode === 'delete' && target.kind === 'workspace' ? (
        <View className="gap-3">
          <Text className="font-medium">{t('sidebar.deleteWorkspaceTitle')}</Text>
          <Text size="sm" className="text-muted">{t('sidebar.deleteWorkspaceBody')}</Text>
          <Text size="sm" className="text-muted">{t('workspace.deleteOlderClients')}</Text>
          <StepActions busy={busy} danger onBack={() => setMode('menu')} confirm={t('common.delete')} onConfirm={() => run(() => workspaceEditor.remove(target.backendId, target.workspaceId))} />
        </View>
      ) : null}
    </BottomSheet>
  );
}

function StepActions({ busy, disabled = false, danger = false, confirm, onBack, onConfirm }: {
  busy: boolean;
  disabled?: boolean;
  danger?: boolean;
  confirm: string;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  return (
    <View className="flex-row justify-end gap-2">
      <Button size="sm" variant="ghost" disabled={busy} onPress={onBack}>{t('common.cancel')}</Button>
      <Button size="sm" variant={danger ? 'destructive' : 'primary'} loading={busy} disabled={disabled} onPress={onConfirm}>{confirm}</Button>
    </View>
  );
}

function TagChip({ label, icon, accessibilityLabel, onPress }: { label: string; icon: 'close' | 'add'; accessibilityLabel?: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      className="flex-row items-center gap-1 rounded-md bg-surface px-2 py-1 active:opacity-70"
    >
      <Text size="xs" className="font-medium text-foreground">{label}</Text>
      <Icon name={icon} size={12} className="text-muted" />
    </Pressable>
  );
}
