import { ConnectionError } from '@todex/protocol/connectionError';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { FlatList, ScrollView, TextInput, View } from 'react-native';
import { withUniwind } from 'uniwind';
import { useT } from '../../i18n';
import { workbenchCache } from '../../session';
import { buildConflictMergeDocument, conflictMarkersRemain, excerptMarkdown, excerptName, isWebFile, lineRangeForOffsets } from '../../session/filePreview';
import { links } from '../../session/links';
import { useLinkStatus } from '../../session/useLinks';
import { listDirectory, WORKSPACE_LIST_LIMIT, type WorkspaceEntry } from '../../session/workspaceData';
import { Markdown } from '../chat/markdown';
import { CodeView } from '../code/code-view';
import { codeLanguage, isMarkdownFile } from '../code/highlight';
import { Dialog } from '../dialog';
import { Icon, iconSource } from '../icon';
import { ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../spinner';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';

const StyledImage = withUniwind(Image);
const StyledTextInput = withUniwind(TextInput);

/** The backend saves text up to 1 MiB; a phone text field stays usable up to about this much. */
const EDIT_LIMIT = 200 * 1024;

type FileView = { name: string; path: string; mimeType: string; text?: string; dataUrl?: string };
type OpenFile = { path: string; status: 'loading' | 'ready' | 'error'; view: FileView | null; error: string };
/** The last directory read; `path` tells a stale listing from the one being shown. */
type Listing = { path: string; status: 'loading' | 'ready' | 'error'; entries: WorkspaceEntry[]; error: string };
/**
 * An open edit: `base` is the text read from the backend, which a save must
 * still find there; `merged` once it holds an adopted merge not saved yet.
 */
type Edit = { base: string; text: string; saving: boolean; merged?: boolean };
/** The manual merge after a save conflict: the marker document being edited and the backend text it was built from. */
type Merge = { text: string; remote: string; error: string };
/** The selectable source view: the selection's offsets in the file's text. */
type Selecting = { start: number; end: number };

function parentOf(path: string, root: string): string {
  if (path === root) return root;
  const parent = path.replace(/\/[^/]*\/?$/, '');
  return parent.length < root.length ? root : parent;
}

/** The fence language of an excerpt: the highlighter's name, none for plain text. */
function fenceLanguage(path: string): string {
  const language = codeLanguage(path);
  return language === 'plaintext' ? '' : language;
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
export function FilesPane({ backendId, workspacePath, target, onAddToChat, onAddExcerpt, onOpenInBrowser }: {
  backendId: string;
  workspacePath: string;
  target?: string;
  /** Adds a reference to the file to the conversation's composer. */
  onAddToChat?: (path: string) => void;
  /** Adds selected text of the file (as Markdown) to the conversation's composer. */
  onAddExcerpt?: (text: string) => void;
  /** Opens a workspace HTML file in the Browser tab (the desktop's `browser-file` links). */
  onOpenInBrowser?: (path: string) => void;
}) {
  const t = useT();
  const notify = useNotify();
  const link = useLinkStatus(backendId);
  const open = link.phase === 'open';
  const workspaceRoot = workspacePath.replace(/\/+$/, '') || workspacePath;
  const [root, setRoot] = useState(workspaceRoot);
  const [directory, setDirectory] = useState(workspaceRoot);
  const [listing, setListing] = useState<Listing>(() => {
    const cached = workspaceRoot ? workbenchCache.getDir(backendId, workspaceRoot) : null;
    return cached
      ? { path: workspaceRoot, status: 'ready', entries: cached.value, error: '' }
      : { path: '', status: 'loading', entries: [], error: '' };
  });
  const [reload, setReload] = useState(0);
  const [file, setFile] = useState<OpenFile | null>(null);
  // Markdown opens rendered, as on the desktop; the source is one tap away.
  const [markdownMode, setMarkdownMode] = useState<'preview' | 'source'>('preview');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [conflict, setConflict] = useState(false);
  const [merging, setMerging] = useState(false);
  const [merge, setMerge] = useState<Merge | null>(null);
  const [selecting, setSelecting] = useState<Selecting | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState<(() => void) | null>(null);
  const [pathDraft, setPathDraft] = useState<string | null>(null);
  const [shownTarget, setShownTarget] = useState<string | undefined>(undefined);
  const previewGeneration = useRef(0);
  const dirty = edit !== null && edit.text !== edit.base;

  // Keep unsaved drafts in memory so dismissing the phone WorkbenchSheet does not lose edits.
  useEffect(() => {
    if (!file) return;
    workbenchCache.setDraft(backendId, file.path, edit ? { base: edit.base, text: edit.text, merged: edit.merged } : null);
  }, [backendId, file, edit]);

  const cachedDir = directory && reload === 0 ? workbenchCache.getDir(backendId, directory) : null;
  useEffect(() => {
    const cached = directory && reload === 0 ? workbenchCache.getDir(backendId, directory) : null;
    if (cached?.fresh) return;
    const api = open && root ? links.link(backendId)?.api() : null;
    if (!api) return;
    // A directory left before its listing arrived must not overwrite the next one.
    let current = true;
    listDirectory(api, directory).then(
      (entries) => {
        workbenchCache.setDir(backendId, directory, entries);
        if (current) setListing({ path: directory, status: 'ready', entries, error: '' });
      },
      (error: unknown) => {
        if (current && !cached) setListing({ path: directory, status: 'error', entries: [], error: error instanceof Error ? error.message : t('workbench.dirReadFailed') });
      },
    );
    return () => { current = false; };
  }, [open, root, directory, backendId, reload, t]);
  const shown = listing.path === directory
    ? listing
    : cachedDir
      ? { path: directory, status: 'ready' as const, entries: cachedDir.value, error: '' }
      : { path: directory, status: 'loading' as const, entries: [], error: '' };

  const preview = async (path: string, forceRefresh = false) => {
    const generation = ++previewGeneration.current;
    const cached = !forceRefresh ? workbenchCache.getFile(backendId, path) : null;
    const savedDraft = !forceRefresh ? workbenchCache.getDraft(backendId, path) : null;
    setMerge(null);
    setSelecting(null);
    setMarkdownMode('preview');
    if (cached) {
      setFile({ path, status: 'ready', view: cached.value, error: '' });
      setEdit(savedDraft ? { base: savedDraft.base, text: savedDraft.text, saving: false, merged: savedDraft.merged } : null);
      if (cached.fresh) return;
    } else {
      setFile({ path, status: 'loading', view: null, error: '' });
      setEdit(null);
    }
    const api = links.link(backendId)?.api();
    if (!api) return;
    try {
      const view = await api.readWorkspaceFile(path);
      workbenchCache.setFile(backendId, path, view);
      if (previewGeneration.current !== generation) return;
      setFile((current) => (current?.path === path ? { path, status: 'ready', view, error: '' } : current));
      if (!cached && savedDraft) {
        setEdit({ base: savedDraft.base, text: savedDraft.text, saving: false, merged: savedDraft.merged });
      }
    } catch (error) {
      if (previewGeneration.current !== generation || cached) return;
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
      const updated = { ...file.view, text };
      workbenchCache.setFile(backendId, path, updated);
      workbenchCache.setDraft(backendId, path, null);
      workbenchCache.invalidateGit(backendId);
      setFile((current) => (current?.path === path && current.view ? { ...current, view: updated } : current));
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

  /**
   * The desktop's "Compare & merge": reads the backend's latest text and opens
   * a marker document of both versions to edit; adopting it continues the
   * edit against that latest text, so saving still checks it.
   */
  const compareMerge = async () => {
    const api = links.link(backendId)?.api();
    if (!api || !file || !edit || merging) return;
    setMerging(true);
    try {
      const latest = await api.readWorkspaceFile(file.path);
      if (typeof latest.text !== 'string') {
        notify({ status: 'danger', title: t('filePreview.mergeUnavailable') });
        return;
      }
      setMerge({ text: buildConflictMergeDocument(edit.text, latest.text, t('filePreview.mergeMarkerLocal'), t('filePreview.mergeMarkerRemote')), remote: latest.text, error: '' });
      setConflict(false);
    } catch {
      notify({ status: 'danger', title: t('filePreview.mergeUnavailable') });
    } finally {
      setMerging(false);
    }
  };

  const adoptMerge = () => {
    if (!merge) return;
    if (conflictMarkersRemain(merge.text)) {
      setMerge({ ...merge, error: t('filePreview.mergeMarkersLeft') });
      return;
    }
    setEdit({ base: merge.remote, text: merge.text, saving: false, merged: true });
    setMerge(null);
  };

  if (!root) {
    return <Text size="sm" className="p-4 text-muted">{t('workbench.noWorkspace')}</Text>;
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
            <Button variant="ghost" size="sm" onPress={() => setConflict(false)}>{t('filePreview.keepEditing')}</Button>
            <Button size="sm" disabled={merging} loading={merging} onPress={() => { void compareMerge(); }}>{t('filePreview.compareMerge')}</Button>
            <Button variant="secondary" size="sm" onPress={() => { setConflict(false); if (file) void preview(file.path, true); }}>{t('filePreview.loadLatest')}</Button>
            <Button variant="destructive" size="sm" onPress={() => { void overwrite(); }}>{t('filePreview.overwrite')}</Button>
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
            <Button variant="ghost" size="sm" onPress={() => setConfirmDiscard(null)}>{t('filePreview.keepEditing')}</Button>
            <Button variant="destructive" size="sm" onPress={() => {
              const action = confirmDiscard;
              setConfirmDiscard(null);
              if (file) workbenchCache.setDraft(backendId, file.path, null);
              setEdit(null);
              action?.();
            }}>{t('filePreview.discard')}</Button>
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
    // Excerpts are picked in a selectable copy of the source, as large as an edit may be.
    const canSelect = Boolean(onAddExcerpt) && text !== null && text.length > 0 && text.length <= EDIT_LIMIT;
    const selected = selecting && text !== null && selecting.end > selecting.start ? text.slice(selecting.start, selecting.end) : '';
    const addExcerpt = () => {
      if (!onAddExcerpt || !selecting || text === null || !selected.trim()) return;
      const reference = excerptName(file.path, lineRangeForOffsets(text, selecting.start, selecting.end));
      onAddExcerpt(excerptMarkdown(t('workbench.excerpt', { name: reference }), file.path, selected, fenceLanguage(file.path)));
      notify({ status: 'success', title: t('workbench.referenceAdded', { name: reference }) });
      setSelecting(null);
    };
    if (merge) {
      return (
        <View className="flex-1">
          <View className="h-11 flex-row items-center gap-1 border-b border-border px-1">
            <Button size="sm" variant="ghost" onPress={() => setMerge(null)}>{t('filePreview.mergeBack')}</Button>
            <Text size="sm" numberOfLines={1} className="flex-1 text-center">{t('filePreview.mergeTitle')}</Text>
            <Button size="sm" onPress={adoptMerge}>{t('filePreview.mergeAdopt')}</Button>
          </View>
          <Text size="xs" className="px-3 pt-2 text-muted">{t('filePreview.mergeHint')}</Text>
          {merge.error ? <Notice status="danger" className="mx-3 mt-2" description={merge.error} /> : null}
          <StyledTextInput
            value={merge.text}
            onChangeText={(next) => setMerge((current) => (current ? { ...current, text: next, error: '' } : current))}
            multiline
            textAlignVertical="top"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            scrollEnabled
            accessibilityLabel={t('filePreview.mergeEditorLabel')}
            className="flex-1 p-3 font-mono text-[13px] leading-[19px] text-foreground"
          />
        </View>
      );
    }
    return (
      <View className="flex-1">
        <View className="h-11 flex-row items-center gap-1 border-b border-border px-1">
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.back')} onPress={() => leaving(() => setFile(null))} icon={iconSource('chevron-back')} />
          <Text size="sm" numberOfLines={1} className="flex-1">{dirty ? `${name} •` : name}</Text>
          {edit ? (
            <>
              <Button size="sm" variant="ghost" disabled={edit.saving} onPress={() => leaving(() => setEdit(null))}>{t('filePreview.cancelEdit')}</Button>
              <Button size="sm" disabled={!dirty || edit.saving} onPress={() => { void save(edit.base); }} loading={edit.saving}>{edit.saving ? t('filePreview.saving') : t('filePreview.save')}</Button>
            </>
          ) : selecting ? (
            <>
              <Button size="sm" variant="ghost" onPress={() => setSelecting(null)}>{t('common.cancel')}</Button>
              <Button size="sm" disabled={!selected.trim()} onPress={addExcerpt}>{t('filePreview.addToChat')}</Button>
            </>
          ) : (
            <>
              {markdown ? (
                <Tabs value={markdownMode} onValueChange={(value) => setMarkdownMode(value === 'source' ? 'source' : 'preview')} variant="segment">
                  <TabsList>
                    <TabsTrigger value="preview" className="py-1">{t('aside.subagentPreview')}</TabsTrigger>
                    <TabsTrigger value="source" className="py-1">{t('aside.subagentSource')}</TabsTrigger>
                  </TabsList>
                </Tabs>
              ) : null}
              {onOpenInBrowser && file.status === 'ready' && isWebFile(file.path) && text !== null ? (
                <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.openWebFile')} onPress={() => onOpenInBrowser(file.path)} icon={iconSource('globe-outline')} />
              ) : null}
              {canSelect ? (
                <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.selectExcerpt')} onPress={() => setSelecting({ start: 0, end: 0 })} icon={iconSource('text-outline')} />
              ) : null}
              {onAddToChat && file.status === 'ready' ? (
                <Button size="icon" variant="ghost" accessibilityLabel={t('filePreview.addToChat')} onPress={() => onAddToChat(file.path)} icon={iconSource('chatbox-ellipses-outline')} />
              ) : null}
              {canEdit ? (
                <Button size="icon" variant="ghost" accessibilityLabel={t('filePreview.edit')} disabled={tooLarge || !open} onPress={() => setEdit({ base: text, text, saving: false })} icon={iconSource('create-outline')} />
              ) : null}
            </>
          )}
        </View>
        {tooLarge && !edit ? <Text size="xs" className="px-3 pt-2 text-muted">{t('filePreview.tooLarge')}</Text> : null}
        {edit?.merged ? <Text size="xs" className="px-3 pt-2 text-warning">{t('filePreview.mergePending')}</Text> : null}
        {selecting && !edit ? <Text size="xs" className="px-3 pt-2 text-muted">{t('workbench.selectExcerptHint')}</Text> : null}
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
            className="flex-1 p-3 font-mono text-[13px] leading-[19px] text-foreground"
          />
        ) : selecting && text !== null ? (
          // A read-only copy of the source the system's selection handles work in:
          // the value never changes and no keyboard comes up.
          <StyledTextInput
            value={text}
            // A key typed on a hardware keyboard renders again, which puts the text back.
            onChangeText={() => setSelecting((current) => (current ? { ...current } : current))}
            onSelectionChange={(event) => {
              const { start, end } = event.nativeEvent.selection;
              setSelecting({ start: Math.min(start, end), end: Math.max(start, end) });
            }}
            multiline
            showSoftInputOnFocus={false}
            caretHidden
            textAlignVertical="top"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            scrollEnabled
            accessibilityLabel={t('workbench.selectExcerpt')}
            className="flex-1 p-3 font-mono text-[13px] leading-[19px] text-foreground"
          />
        ) : file.status === 'loading' ? (
          <View className="flex-1 items-center justify-center gap-2">
            <Spinner />
            <Text size="sm" className="text-muted">{t('workbench.readingFile')}</Text>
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
          <Text size="sm" className="p-4 text-muted">{t('workbench.binaryFile')}</Text>
        )}
        {dialogs}
      </View>
    );
  }

  const relative = directory === root ? '' : directory.slice(root.length);
  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-1 border-b border-border px-1">
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.back')} disabled={directory === root} onPress={() => setDirectory(parentOf(directory, root))} icon={iconSource('chevron-back')} />
        <Text size="xs" numberOfLines={1} className="flex-1 text-muted">
          {root.slice(root.lastIndexOf('/') + 1) || root}{relative}
        </Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.pathLabel')} onPress={() => setPathDraft(pathDraft === null ? directory : null)} icon={iconSource('navigate-outline')} />
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.refreshDir')} disabled={!open} onPress={() => {
          setListing((current) => ({ ...current, status: 'loading' }));
          setReload((count) => count + 1);
        }} icon={iconSource('refresh')} />
      </View>
      {pathDraft !== null ? (
        <View className="flex-row items-center gap-1 border-b border-border px-2 py-1.5">
          <Input className="flex-1" value={pathDraft} onChangeText={setPathDraft} accessibilityLabel={t('workbench.pathLabel')} autoCapitalize="none" autoCorrect={false} autoFocus returnKeyType="go" onSubmitEditing={() => {
                // An absolute path re-roots the listing (the desktop's path field); a relative one is under the root.
                const next = pathDraft.trim().replace(/\/+$/, '');
                if (!next) return;
                const absolute = next.startsWith('/') ? next : `${root}/${next}`;
                setRoot(absolute);
                setDirectory(absolute);
                setPathDraft(null);
              }} />
          <Button size="icon" variant="ghost" accessibilityLabel={t('common.cancel')} onPress={() => setPathDraft(null)} icon={iconSource('close')} />
        </View>
      ) : null}
      {shown.status === 'error' ? (
        <View className="p-3">
          <Notice status="danger" description={shown.error} />
        </View>
      ) : !open && !shown.entries.length ? (
        <Text size="sm" className="p-4 text-muted">{t('workbench.disconnected')}</Text>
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
              truncate
              onPress={() => (item.kind === 'directory' ? setDirectory(item.path) : void preview(item.path))}
              prefix={<Icon name={item.kind === 'directory' ? 'folder-outline' : 'document-text-outline'} size={18} className="text-muted" />}
              title={item.name}
            />
          )}
          ListEmptyComponent={<Text size="sm" className="p-2 text-muted">{t('workbench.treeEmpty')}</Text>}
          ListFooterComponent={shown.entries.length >= WORKSPACE_LIST_LIMIT
            ? <Text size="xs" className="p-2 text-muted">{t('workbench.treeTruncated', { count: WORKSPACE_LIST_LIMIT })}</Text>
            : undefined}
        />
      )}
      {dialogs}
    </View>
  );
}
