import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../../components/beui/beui/components/button';
import { Input } from '../../components/beui/beui/components/input';
import { Dialog } from '../../components/dialog';
import { Field } from '../../components/field';
import { Icon } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Notice } from '../../components/notice';
import { SelectMenu } from '../../components/settings/select-menu';
import { Spinner } from '../../components/spinner';
import { Text } from '../../components/text';
import { useT } from '../../i18n';
import { conversationList, workspaceEditor } from '../../session';
import { isPaired } from '../../session/backends';
import { useBackends } from '../../session/useBackends';
import { folderName, type DirectoryListing } from '../../session/workspaces';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * A new workspace, or one edited (`workspaceId`): the desktop's
 * `CreateWorkspaceModal`. The directory is typed or picked by browsing the
 * backend's workspace roots, where a new folder can be made; the name
 * defaults to the folder's.
 */
export default function WorkspaceEditScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ backendId?: string; workspaceId?: string }>();
  const { profiles } = useBackends();
  const paired = useMemo(() => profiles.filter((profile) => isPaired(profile) && !profile.disabled), [profiles]);
  const [pickedBackend, setPickedBackend] = useState(params.backendId ?? '');
  const backendId = paired.some((profile) => profile.id === pickedBackend) ? pickedBackend : paired[0]?.id ?? '';
  // Edited: the workspace as the list had it when the screen opened.
  const [editing] = useState(() => (params.workspaceId && params.backendId
    ? conversationList.data(params.backendId).workspaces.find((item) => item.id === params.workspaceId) ?? null
    : null));
  const [name, setName] = useState(editing?.record?.name ?? editing?.name ?? '');
  const [path, setPath] = useState(editing?.path ?? '');
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [newFolder, setNewFolder] = useState<string | null>(null);

  const browse = useCallback(async (at?: string) => {
    if (!backendId) return;
    setBrowsing(true);
    setError('');
    try {
      const next = await workspaceEditor.directories(backendId, at || undefined);
      setListing(next);
      setPath(next.current);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBrowsing(false);
    }
  }, [backendId]);
  // Opens at the edited workspace, else at the backend's first root (again when another backend is picked).
  const startAt = editing?.path;
  useEffect(() => {
    if (!backendId) return undefined;
    let alive = true;
    workspaceEditor.directories(backendId, startAt).then(
      (next) => {
        if (!alive) return;
        setListing(next);
        setPath((current) => current || next.current);
      },
      (failure: unknown) => { if (alive) setError(errorText(failure)); },
    );
    return () => { alive = false; };
  }, [backendId, startAt]);

  const createFolder = async () => {
    if (!listing || newFolder === null || !newFolder.trim()) return;
    setBrowsing(true);
    setError('');
    try {
      const next = await workspaceEditor.createDirectory(backendId, listing.current, newFolder);
      setListing(next);
      setPath(next.current);
      setNewFolder(null);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBrowsing(false);
    }
  };

  const save = async () => {
    if (!backendId || !path.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      if (editing) await workspaceEditor.update(backendId, editing.id, { name: name.trim() || folderName(path), path });
      else await workspaceEditor.create(backendId, { name, path });
      router.back();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: editing ? t('app.workspaceEditTitle') : t('app.workspaceCreateTitle'),
          headerRight: () => (
            <Button className="self-center" size="sm" variant="ghost" loading={saving} disabled={!backendId || !path.trim()} onPress={() => { void save(); }}>
              {editing ? t('common.save') : t('app.workspaceCreate')}
            </Button>
          ),
        }}
      />
      <KeyboardAwareScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background"
        contentContainerClassName="gap-5 p-4 pb-10"
        keyboardShouldPersistTaps="handled"
        bottomOffset={16}
      >
        {error ? <Notice status="danger" description={error} onClose={() => setError('')} closeLabel={t('common.close')} /> : null}
        {!paired.length ? <Notice status="warning" description={t('conversations.notConnected')} /> : null}
        {!editing && paired.length > 1 ? (
          <SelectMenu
            label={t('app.workspaceBackend')}
            value={backendId}
            options={paired.map((profile) => ({ id: profile.id, label: profile.name }))}
            onChange={(id) => { setPickedBackend(id); setListing(null); setPath(''); }}
          />
        ) : null}
        <Field label={t('app.workspaceName')}>
          <Input value={name} onChangeText={setName} placeholder={path ? folderName(path) : t('app.workspaceName')} returnKeyType="done" />
        </Field>
        <Field label={t('app.workspaceDirectory')} isRequired>
          <Input
            value={path}
            onChangeText={setPath}
            placeholder={t('app.workspaceDirectory')}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            // A typed path opens there.
            onSubmitEditing={() => { void browse(path.trim()); }}
          />
        </Field>
        {listing && listing.roots.length > 1 ? (
          <SelectMenu
            label={t('app.workspaceRoot')}
            value={listing.roots.find((root) => listing.current === root || listing.current.startsWith(`${root}/`)) ?? listing.roots[0] ?? ''}
            options={listing.roots.map((root) => ({ id: root, label: root }))}
            onChange={(root) => { void browse(root); }}
          />
        ) : null}
        <View className="gap-2">
          <View className="flex-row items-center gap-2">
            <Text size="sm" className="flex-1 font-medium text-muted" numberOfLines={1} ellipsizeMode="head">{listing?.current ?? ''}</Text>
            {browsing || (!listing && !error && backendId) ? <Spinner size="small" /> : null}
            <Button size="sm" variant="ghost" disabled={!listing || browsing} onPress={() => setNewFolder('')}>{t('app.workspaceNewFolder')}</Button>
          </View>
          {listing ? (
            <ListGroup>
              {listing.parent ? (
                <ListGroupItem
                  truncate
                  prefix={<Icon name="return-up-back-outline" size={18} className="text-muted" />}
                  title=".."
                  onPress={() => { if (listing.parent) void browse(listing.parent); }}
                />
              ) : null}
              {listing.entries.map((entry) => (
                <ListGroupItem
                  truncate
                  key={entry.path}
                  prefix={<Icon name="folder-outline" size={18} className="text-muted" />}
                  title={entry.name}
                  onPress={() => { void browse(entry.path); }}
                />
              ))}
            </ListGroup>
          ) : null}
        </View>
      </KeyboardAwareScrollView>
      <Dialog
        isOpen={newFolder !== null}
        onClose={() => setNewFolder(null)}
        title={t('app.workspaceNewFolder')}
        actions={(
          <>
            <Button size="sm" variant="ghost" onPress={() => setNewFolder(null)}>{t('common.cancel')}</Button>
            <Button size="sm" loading={browsing} disabled={!newFolder?.trim()} onPress={() => { void createFolder(); }}>{t('app.workspaceCreate')}</Button>
          </>
        )}
      >
        <Input value={newFolder ?? ''} onChangeText={setNewFolder} placeholder={t('app.workspaceNewFolderName')} autoFocus autoCapitalize="none" autoCorrect={false} />
      </Dialog>
    </>
  );
}
