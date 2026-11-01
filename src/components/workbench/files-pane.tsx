import { Image } from 'expo-image';
import { Alert, Button, ListGroup, Spinner, Tabs, Typography } from 'heroui-native';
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
    return <Typography.Paragraph type="body-sm" color="muted" className="p-4">{t('workbench.noWorkspace')}</Typography.Paragraph>;
  }

  if (file) {
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    const text = file.status === 'ready' && typeof file.view?.text === 'string' && !file.view.mimeType.startsWith('image/') ? file.view.text : null;
    const markdown = text !== null && isMarkdownFile(file.path);
    return (
      <View className="flex-1">
        <View className="h-11 flex-row items-center gap-1 border-b border-border px-1">
          <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('workbench.back')} onPress={() => setFile(null)}>
            <Icon name="chevron-back" size={20} className="text-foreground" />
          </Button>
          <Typography.Paragraph type="body-sm" numberOfLines={1} className="flex-1">{name}</Typography.Paragraph>
          {markdown ? (
            <Tabs value={markdownMode} onValueChange={(value) => setMarkdownMode(value === 'source' ? 'source' : 'preview')} variant="primary">
              <Tabs.List>
                <Tabs.Indicator />
                <Tabs.Trigger value="preview"><Tabs.Label>{t('aside.subagentPreview')}</Tabs.Label></Tabs.Trigger>
                <Tabs.Trigger value="source"><Tabs.Label>{t('aside.subagentSource')}</Tabs.Label></Tabs.Trigger>
              </Tabs.List>
            </Tabs>
          ) : null}
        </View>
        {file.status === 'loading' ? (
          <View className="flex-1 items-center justify-center gap-2">
            <Spinner />
            <Typography.Paragraph type="body-sm" color="muted">{t('workbench.readingFile')}</Typography.Paragraph>
          </View>
        ) : file.status === 'error' ? (
          <View className="p-3">
            <Alert status="danger">
              <Alert.Indicator />
              <Alert.Content><Alert.Description>{file.error}</Alert.Description></Alert.Content>
            </Alert>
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
          <Typography.Paragraph type="body-sm" color="muted" className="p-4">{t('workbench.binaryFile')}</Typography.Paragraph>
        )}
      </View>
    );
  }

  const relative = directory === root ? '' : directory.slice(root.length);
  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-1 border-b border-border px-1">
        <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('workbench.back')} isDisabled={directory === root} onPress={() => setDirectory(parentOf(directory, root))}>
          <Icon name="chevron-back" size={20} className="text-foreground" />
        </Button>
        <Typography.Paragraph type="body-xs" color="muted" numberOfLines={1} className="flex-1">
          {root.slice(root.lastIndexOf('/') + 1) || root}{relative}
        </Typography.Paragraph>
        <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('workbench.refreshDir')} isDisabled={!open} onPress={() => {
          setListing((current) => ({ ...current, status: 'loading' }));
          setReload((count) => count + 1);
        }}>
          <Icon name="refresh" size={18} className="text-foreground" />
        </Button>
      </View>
      {shown.status === 'error' ? (
        <View className="p-3">
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content><Alert.Description>{shown.error}</Alert.Description></Alert.Content>
          </Alert>
        </View>
      ) : !open && !shown.entries.length ? (
        <Typography.Paragraph type="body-sm" color="muted" className="p-4">{t('workbench.disconnected')}</Typography.Paragraph>
      ) : shown.status === 'loading' && !shown.entries.length ? (
        <View className="flex-1 items-center justify-center"><Spinner /></View>
      ) : (
        <FlatList
          className="flex-1"
          contentContainerClassName="p-2"
          data={shown.entries}
          keyExtractor={(entry) => entry.path}
          renderItem={({ item }) => (
            <ListGroup.Item onPress={() => (item.kind === 'directory' ? setDirectory(item.path) : void preview(item))}>
              <ListGroup.ItemPrefix>
                <Icon name={item.kind === 'directory' ? 'folder-outline' : 'document-text-outline'} size={18} className="text-muted" />
              </ListGroup.ItemPrefix>
              <ListGroup.ItemContent>
                <ListGroup.ItemTitle numberOfLines={1}>{item.name}</ListGroup.ItemTitle>
              </ListGroup.ItemContent>
            </ListGroup.Item>
          )}
          ListEmptyComponent={<Typography.Paragraph type="body-sm" color="muted" className="p-2">{t('workbench.treeEmpty')}</Typography.Paragraph>}
          ListFooterComponent={shown.entries.length >= WORKSPACE_LIST_LIMIT
            ? <Typography.Paragraph type="body-xs" color="muted" className="p-2">{t('workbench.treeTruncated', { count: WORKSPACE_LIST_LIMIT })}</Typography.Paragraph>
            : undefined}
        />
      )}
    </View>
  );
}
