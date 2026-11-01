import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import { withUniwind } from 'uniwind';
import { useT } from '../../i18n';
import { links } from '../../session/links';
import { useLinkStatus } from '../../session/useLinks';
import { listDirectory, WORKSPACE_LIST_LIMIT, type WorkspaceEntry } from '../../session/workspaceData';
import { Markdown } from '../chat/markdown';
import { CodeView } from '../code/code-view';
import { codeLanguage, isMarkdownFile } from '../code/highlight';
import { Icon } from '../icon';
import { ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Text } from '../ui/text';

const StyledImage = withUniwind(Image);

type FileView = { name: string; path: string; mimeType: string; text?: string; dataUrl?: string };
/** The last directory read; `path` tells a stale listing from the one being shown. */
type Listing = { path: string; status: 'loading' | 'ready' | 'error'; entries: WorkspaceEntry[]; error: string };

function parentOf(path: string, root: string): string {
  if (path === root) return root;
  const parent = path.replace(/\/[^/]*\/?$/, '');
  return parent.length < root.length ? root : parent;
}

/**
 * The workspace's files, one directory at a time (folders first), with a
 * read-only preview of text and images (`GET /v2/workspace/entries` and
 * `/v2/workspace/file`, as the desktop's Files pane reads them).
 */
export function FilesPane({ backendId, workspacePath }: { backendId: string; workspacePath: string }) {
  const t = useT();
  const link = useLinkStatus(backendId);
  const open = link.phase === 'open';
  const root = workspacePath.replace(/\/+$/, '') || workspacePath;
  const [directory, setDirectory] = useState(root);
  const [listing, setListing] = useState<Listing>({ path: '', status: 'loading', entries: [], error: '' });
  const [reload, setReload] = useState(0);
  const [file, setFile] = useState<{ path: string; status: 'loading' | 'ready' | 'error'; view: FileView | null; error: string } | null>(null);
  // Markdown opens rendered, as on the desktop; the source is one tap away.
  const [markdownMode, setMarkdownMode] = useState<'preview' | 'source'>('preview');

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

  const preview = async (entry: WorkspaceEntry) => {
    const api = links.link(backendId)?.api();
    if (!api) return;
    setFile({ path: entry.path, status: 'loading', view: null, error: '' });
    setMarkdownMode('preview');
    try {
      const view = await api.readWorkspaceFile(entry.path);
      setFile((current) => (current?.path === entry.path ? { path: entry.path, status: 'ready', view, error: '' } : current));
    } catch (error) {
      const message = error instanceof Error ? error.message : t('workbench.fileReadFailed');
      setFile((current) => (current?.path === entry.path ? { path: entry.path, status: 'error', view: null, error: message } : current));
    }
  };

  if (!root) {
    return <Text size="sm" className="p-4 text-muted-foreground">{t('workbench.noWorkspace')}</Text>;
  }

  if (file) {
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    const text = file.status === 'ready' && typeof file.view?.text === 'string' && !file.view.mimeType.startsWith('image/') ? file.view.text : null;
    const markdown = text !== null && isMarkdownFile(file.path);
    return (
      <View className="flex-1">
        <View className="h-11 flex-row items-center gap-1 border-b border-border px-1">
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.back')} onPress={() => setFile(null)}>
            <Icon name="chevron-back" size={20} className="text-foreground" />
          </Button>
          <Text size="sm" numberOfLines={1} className="flex-1">{name}</Text>
          {markdown ? (
            <Tabs value={markdownMode} onValueChange={(value) => setMarkdownMode(value === 'source' ? 'source' : 'preview')}>
              <TabsTrigger value="preview" className="py-1"><TabsTriggerText className="text-xs">{t('aside.subagentPreview')}</TabsTriggerText></TabsTrigger>
              <TabsTrigger value="source" className="py-1"><TabsTriggerText className="text-xs">{t('aside.subagentSource')}</TabsTriggerText></TabsTrigger>
            </Tabs>
          ) : null}
        </View>
        {file.status === 'loading' ? (
          <View className="flex-1 items-center justify-center gap-2">
            <Spinner />
            <Text size="sm" className="text-muted-foreground">{t('workbench.readingFile')}</Text>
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
          <Text size="sm" className="p-4 text-muted-foreground">{t('workbench.binaryFile')}</Text>
        )}
      </View>
    );
  }

  const relative = directory === root ? '' : directory.slice(root.length);
  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-1 border-b border-border px-1">
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.back')} isDisabled={directory === root} onPress={() => setDirectory(parentOf(directory, root))}>
          <Icon name="chevron-back" size={20} className="text-foreground" />
        </Button>
        <Text size="xs" numberOfLines={1} className="flex-1 text-muted-foreground">
          {root.slice(root.lastIndexOf('/') + 1) || root}{relative}
        </Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.refreshDir')} isDisabled={!open} onPress={() => {
          setListing((current) => ({ ...current, status: 'loading' }));
          setReload((count) => count + 1);
        }}>
          <Icon name="refresh" size={18} className="text-foreground" />
        </Button>
      </View>
      {shown.status === 'error' ? (
        <View className="p-3">
          <Notice status="danger" description={shown.error} />
        </View>
      ) : !open && !shown.entries.length ? (
        <Text size="sm" className="p-4 text-muted-foreground">{t('workbench.disconnected')}</Text>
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
              onPress={() => (item.kind === 'directory' ? setDirectory(item.path) : void preview(item))}
              prefix={<Icon name={item.kind === 'directory' ? 'folder-outline' : 'document-text-outline'} size={18} className="text-muted-foreground" />}
              title={item.name}
            />
          )}
          ListEmptyComponent={<Text size="sm" className="p-2 text-muted-foreground">{t('workbench.treeEmpty')}</Text>}
          ListFooterComponent={shown.entries.length >= WORKSPACE_LIST_LIMIT
            ? <Text size="xs" className="p-2 text-muted-foreground">{t('workbench.treeTruncated', { count: WORKSPACE_LIST_LIMIT })}</Text>
            : undefined}
        />
      )}
    </View>
  );
}
