import { ConnectionError } from '@todex/protocol/connectionError';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { FlatList, ScrollView, TextInput, View } from 'react-native';
import { withUniwind } from 'uniwind';
import { useT } from '../../i18n';
import { links } from '../../session/links';
import { useLinkStatus } from '../../session/useLinks';
import { listDirectory, WORKSPACE_LIST_LIMIT, type WorkspaceEntry } from '../../session/workspaceData';
import { Markdown } from '../chat/markdown';
import { CodeView } from '../code/code-view';
import { codeLanguage, isMarkdownFile } from '../code/highlight';
import { Dialog } from '../dialog';
import { Icon } from '../icon';
import { ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Text } from '../ui/text';

const StyledImage = withUniwind(Image);
const StyledTextInput = withUniwind(TextInput);

/** The backend saves text up to 1 MiB; a phone text field stays usable up to about this much. */
const EDIT_LIMIT = 200 * 1024;

type FileView = { name: string; path: string; mimeType: string; text?: string; dataUrl?: string };
type OpenFile = { path: string; status: 'loading' | 'ready' | 'error'; view: FileView | null; error: string };
/** The last directory read; `path` tells a stale listing from the one being shown. */
type Listing = { path: string; status: 'loading' | 'ready' | 'error'; entries: WorkspaceEntry[]; error: string };
/** An open edit: `base` is the text read from the backend, which a save must still find there. */
type Edit = { base: string; text: string; saving: boolean };

function parentOf(path: string, root: string): string {
  if (path === root) return root;
  const parent = path.replace(/\/[^/]*\/?$/, '');
  return parent.length < root.length ? root : parent;
}

const directoryOf = (path: string) => path.replace(/\/[^/]*$/, '') || '/';

/** Only text and JSON files can be saved (`PUT /v2/workspace/file`). */
const editable = (view: FileView | null) => Boolean(view && typeof view.text === 'string'
  && (view.mimeType.startsWith('text/') || view.mimeType === 'application/json'));

/**
 * The workspace's files, one directory at a time (folders first), with a
 * preview of text and images and, for text, editing (`GET /v2/workspace/entries`
 * and `/v2/workspace/file`, saved with `expectedText` as the desktop's Files
 * pane does). A save that finds the file changed asks before overwriting;
 * leaving unsaved edits asks first. `target` opens a file (a path tapped in
 * a terminal); the path field re-roots the listing.
 */
export function FilesPane({ backendId, workspacePath, target, onAddToChat }: {
  backendId: string;
  workspacePath: string;
  target?: string;
  /** Adds a reference to the file to the conversation's composer. */
  onAddToChat?: (path: string) => void;
}) {
  const t = useT();
  const notify = useNotify();
  const link = useLinkStatus(backendId);
  const open = link.phase === 'open';
  const workspaceRoot = workspacePath.replace(/\/+$/, '') || workspacePath;
  const [root, setRoot] = useState(workspaceRoot);
  const [directory, setDirectory] = useState(workspaceRoot);
  const [listing, setListing] = useState<Listing>({ path: '', status: 'loading', entries: [], error: '' });
  const [reload, setReload] = useState(0);
  const [file, setFile] = useState<OpenFile | null>(null);
  // Markdown opens rendered, as on the desktop; the source is one tap away.
  const [markdownMode, setMarkdownMode] = useState<'preview' | 'source'>('preview');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState<(() => void) | null>(null);
  const [pathDraft, setPathDraft] = useState<string | null>(null);
  const [shownTarget, setShownTarget] = useState<string | undefined>(undefined);
  const dirty = edit !== null && edit.text !== edit.base;

  useEffect(() => {
    const api = open && root ? links.link(backendId)?.api() : null;
    if (!api) return;
    // A directory left before its listing arrived must not overwrite the next one.
    let current = true;
    listDirectory(api, directory).then(
      (entries) => { if (current) setListing({ path: directory, status: 'ready', entries, error: '' }); },
      (error: unknown) => {
        if (current) setListing({ path: directory, status: 'error', entries: [], error: error instanceof Error ? error.message : t('workbench.dirReadFailed') });
      },
    );
    return () => { current = false; };
  }, [open, root, directory, backendId, reload, t]);
  const shown = listing.path === directory ? listing : { path: directory, status: 'loading' as const, entries: [], error: '' };

  const preview = async (path: string) => {
    const api = links.link(backendId)?.api();
    if (!api) return;
    setFile({ path, status: 'loading', view: null, error: '' });
    setEdit(null);
    setMarkdownMode('preview');
    try {
      const view = await api.readWorkspaceFile(path);
      setFile((current) => (current?.path === path ? { path, status: 'ready', view, error: '' } : current));
    } catch (error) {
      const message = error instanceof Error ? error.message : t('workbench.fileReadFailed');
      setFile((current) => (current?.path === path ? { path, status: 'error', view: null, error: message } : current));
    }
  };

  // A file opened from elsewhere (a terminal) replaces what is shown, once the link can read it.
  useEffect(() => {
    if (!target || target === shownTarget || !open) return;
    const timer = setTimeout(() => {
      setShownTarget(target);
      setDirectory(directoryOf(target).startsWith(root) ? directoryOf(target) : root);
      void preview(target);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new target opens a file
  }, [target, open]);

  /** Runs `action` now, or after confirming that unsaved edits may go. */
  const leaving = (action: () => void) => {
    if (dirty) setConfirmDiscard(() => action);
    else action();
  };

  const save = async (expected: string) => {
    const api = links.link(backendId)?.api();
    if (!api || !edit || !file?.view) return;
    const { text } = edit;
    const path = file.path;
    setEdit({ ...edit, saving: true });
    try {
      await api.saveWorkspaceFile(path, text, expected);
      setFile((current) => (current?.path === path && current.view ? { ...current, view: { ...current.view, text } } : current));
      setEdit(null);
      notify({ status: 'success', title: t('filePreview.saved') });
    } catch (error) {
      setEdit((current) => (current ? { ...current, saving: false } : current));
      if (error instanceof ConnectionError && error.httpStatus === 409) setConflict(true);
      else notify({ status: 'danger', title: t('workbench.fileSaveFailed'), description: error instanceof Error ? error.message : undefined });
    }
  };

  /** Saves over a file that changed since it was opened: the text there now becomes the expected one. */
  const overwrite = async () => {
    setConflict(false);
    const api = links.link(backendId)?.api();
    if (!api || !file) return;
    try {
      const latest = await api.readWorkspaceFile(file.path);
      await save(latest.text ?? '');
    } catch (error) {
      notify({ status: 'danger', title: t('workbench.fileSaveFailed'), description: error instanceof Error ? error.message : undefined });
    }
  };

  if (!root) {
    return <Text variant="body-2" className="p-4 text-text-secondary">{t('workbench.noWorkspace')}</Text>;
  }

  const dialogs = (
    <>
      <Dialog
        isOpen={conflict}
        onClose={() => setConflict(false)}
        title={t('filePreview.conflictTitle')}
        description={t('filePreview.conflictBodyPhone')}
        actions={(
          <>
            <Button variant="ghost" size="sm" onPress={() => setConflict(false)}><ButtonText>{t('filePreview.keepEditing')}</ButtonText></Button>
            <Button variant="secondary" size="sm" onPress={() => { setConflict(false); if (file) void preview(file.path); }}>
              <ButtonText>{t('filePreview.loadLatest')}</ButtonText>
            </Button>
            <Button variant="destructive" size="sm" onPress={() => { void overwrite(); }}><ButtonText>{t('filePreview.overwrite')}</ButtonText></Button>
          </>
        )}
      />
      <Dialog
        isOpen={confirmDiscard !== null}
        onClose={() => setConfirmDiscard(null)}
        title={t('filePreview.unsaved')}
        description={t('filePreview.discardChanges')}
        actions={(
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirmDiscard(null)}><ButtonText>{t('filePreview.keepEditing')}</ButtonText></Button>
            <Button variant="destructive" size="sm" onPress={() => {
              const action = confirmDiscard;
              setConfirmDiscard(null);
              setEdit(null);
              action?.();
            }}>
              <ButtonText>{t('filePreview.discard')}</ButtonText>
            </Button>
          </>
        )}
      />
    </>
  );

  if (file) {
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    const text = file.status === 'ready' && typeof file.view?.text === 'string' && !file.view.mimeType.startsWith('image/') ? file.view.text : null;
    const markdown = text !== null && isMarkdownFile(file.path);
    const canEdit = editable(file.view) && text !== null;
    const tooLarge = canEdit && text.length > EDIT_LIMIT;
    return (
      <View className="flex-1">
        <View className="h-11 flex-row items-center gap-1 border-b border-separator-border px-1">
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.back')} onPress={() => leaving(() => setFile(null))}>
            <Icon name="chevron-back" size={20} className="text-text-primary" />
          </Button>
          <Text variant="body-2" numberOfLines={1} className="flex-1">{dirty ? `${name} •` : name}</Text>
          {edit ? (
            <>
              <Button size="sm" variant="ghost" isDisabled={edit.saving} onPress={() => leaving(() => setEdit(null))}>
                <ButtonText>{t('filePreview.cancelEdit')}</ButtonText>
              </Button>
              <Button size="sm" isDisabled={!dirty || edit.saving} onPress={() => { void save(edit.base); }}>
                {edit.saving ? <ButtonSpinner /> : null}
                <ButtonText>{edit.saving ? t('filePreview.saving') : t('filePreview.save')}</ButtonText>
              </Button>
            </>
          ) : (
            <>
              {markdown ? (
                <Tabs value={markdownMode} onValueChange={(value) => setMarkdownMode(value === 'source' ? 'source' : 'preview')}>
                  <TabsTrigger value="preview" className="px-1.5 py-0.5"><TabsTriggerText size="small">{t('aside.subagentPreview')}</TabsTriggerText></TabsTrigger>
                  <TabsTrigger value="source" className="px-1.5 py-0.5"><TabsTriggerText size="small">{t('aside.subagentSource')}</TabsTriggerText></TabsTrigger>
                </Tabs>
              ) : null}
              {onAddToChat && file.status === 'ready' ? (
                <Button size="icon" variant="ghost" accessibilityLabel={t('filePreview.addToChat')} onPress={() => onAddToChat(file.path)}>
                  <Icon name="chatbox-ellipses-outline" size={18} className="text-text-primary" />
                </Button>
              ) : null}
              {canEdit ? (
                <Button
                  size="icon"
                  variant="ghost"
                  accessibilityLabel={t('filePreview.edit')}
                  isDisabled={tooLarge || !open}
                  onPress={() => setEdit({ base: text, text, saving: false })}
                >
                  <Icon name="create-outline" size={18} className="text-text-primary" />
                </Button>
              ) : null}
            </>
          )}
        </View>
        {tooLarge && !edit ? <Text variant="caption-1" className="px-3 pt-2 text-text-secondary">{t('filePreview.tooLarge')}</Text> : null}
        {edit ? (
          <StyledTextInput
            value={edit.text}
            onChangeText={(next) => setEdit((current) => (current ? { ...current, text: next } : current))}
            multiline
            textAlignVertical="top"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            scrollEnabled
            accessibilityLabel={t('filePreview.editorLabel')}
            className="flex-1 p-3 font-mono text-[13px] leading-[19px] text-text-primary"
          />
        ) : file.status === 'loading' ? (
          <View className="flex-1 items-center justify-center gap-2">
            <Spinner />
            <Text variant="body-2" className="text-text-secondary">{t('workbench.readingFile')}</Text>
          </View>
        ) : file.status === 'error' ? (
          <View className="p-3">
            <Notice status="danger" description={file.error} />
          </View>
        ) : file.view?.dataUrl && file.view.mimeType.startsWith('image/') ? (
          <StyledImage source={{ uri: file.view.dataUrl }} contentFit="contain" className="flex-1 m-3" accessibilityLabel={name} />
        ) : markdown && markdownMode === 'preview' ? (
          <ScrollView className="flex-1" contentContainerClassName="p-3">
            <Markdown text={text} />
          </ScrollView>
        ) : text !== null ? (
          <CodeView code={text} language={codeLanguage(file.path)} />
        ) : (
          <Text variant="body-2" className="p-4 text-text-secondary">{t('workbench.binaryFile')}</Text>
        )}
        {dialogs}
      </View>
    );
  }

  const relative = directory === root ? '' : directory.slice(root.length);
  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-1 border-b border-separator-border px-1">
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.back')} isDisabled={directory === root} onPress={() => setDirectory(parentOf(directory, root))}>
          <Icon name="chevron-back" size={20} className="text-text-primary" />
        </Button>
        <Text variant="caption-1" numberOfLines={1} className="flex-1 text-text-secondary">
          {root.slice(root.lastIndexOf('/') + 1) || root}{relative}
        </Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.pathLabel')} onPress={() => setPathDraft(pathDraft === null ? directory : null)}>
          <Icon name="navigate-outline" size={17} className={pathDraft !== null ? 'text-primary' : 'text-text-primary'} />
        </Button>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.refreshDir')} isDisabled={!open} onPress={() => {
          setListing((current) => ({ ...current, status: 'loading' }));
          setReload((count) => count + 1);
        }}>
          <Icon name="refresh" size={18} className="text-text-primary" />
        </Button>
      </View>
      {pathDraft !== null ? (
        <View className="flex-row items-center gap-1 border-b border-separator-border px-2 py-1.5">
          <Input className="h-9 flex-1">
            <InputField
              value={pathDraft}
              onChangeText={setPathDraft}
              accessibilityLabel={t('workbench.pathLabel')}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              returnKeyType="go"
              onSubmitEditing={() => {
                // An absolute path re-roots the listing (the desktop's path field); a relative one is under the root.
                const next = pathDraft.trim().replace(/\/+$/, '');
                if (!next) return;
                const absolute = next.startsWith('/') ? next : `${root}/${next}`;
                setRoot(absolute);
                setDirectory(absolute);
                setPathDraft(null);
              }}
            />
          </Input>
          <Button size="icon" variant="ghost" accessibilityLabel={t('common.cancel')} onPress={() => setPathDraft(null)}>
            <Icon name="close" size={17} className="text-text-primary" />
          </Button>
        </View>
      ) : null}
      {shown.status === 'error' ? (
        <View className="p-3">
          <Notice status="danger" description={shown.error} />
        </View>
      ) : !open && !shown.entries.length ? (
        <Text variant="body-2" className="p-4 text-text-secondary">{t('workbench.disconnected')}</Text>
      ) : shown.status === 'loading' && !shown.entries.length ? (
        <View className="flex-1 items-center justify-center"><Spinner /></View>
      ) : (
        <FlatList
          className="flex-1"
          contentContainerClassName="p-2"
          data={shown.entries}
          keyExtractor={(entry) => entry.path}
          renderItem={({ item }) => (
            <ListGroupItem
              onPress={() => (item.kind === 'directory' ? setDirectory(item.path) : void preview(item.path))}
              prefix={<Icon name={item.kind === 'directory' ? 'folder-outline' : 'document-text-outline'} size={18} className="text-text-secondary" />}
              title={item.name}
            />
          )}
          ListEmptyComponent={<Text variant="body-2" className="p-2 text-text-secondary">{t('workbench.treeEmpty')}</Text>}
          ListFooterComponent={shown.entries.length >= WORKSPACE_LIST_LIMIT
            ? <Text variant="caption-1" className="p-2 text-text-secondary">{t('workbench.treeTruncated', { count: WORKSPACE_LIST_LIMIT })}</Text>
            : undefined}
        />
      )}
      {dialogs}
    </View>
  );
}
