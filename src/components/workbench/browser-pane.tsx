import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TurboModuleRegistry, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { composerDrafts } from '../../session/composerDrafts';
import { parsePort, previewServers, urlPort, type PreviewWebStorage } from '../../session/previewServers';
import { useStore } from '../../session/store';
import { workbenchTabs } from '../../session/workbenchTabs';
import { Icon } from '../icon';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { useThemeColors } from '../use-theme-colors';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { browserNavigation, parseAddress } from './browser-navigation';
import { parsePickedMessage, pickerScript } from './browser-picker';
import type { BrowserWebViewHandle } from './browser-webview';

/**
 * A build made before react-native-webview or the local `preview-server`
 * module was added cannot show pages: the Browser tab is left out there (and
 * on web, which has no loopback server).
 */
export const browserTabAvailable = previewServers.available && TurboModuleRegistry.get('RNCWebViewModule') != null;
const BrowserWebView = lazy(() => import('./browser-webview'));

const NO_PORTS: number[] = [];

function isMessageKey(value: string): value is MessageKey {
  return value === 'workbench.invalidUrl' || value === 'workbench.httpOnly' || value === 'workbench.loopbackOnly';
}

/**
 * A Workbench browser tab, ported from the desktop's `BrowserPane`: an
 * address bar for the backend host's loopback pages, back, reload, extra
 * ports and the element picker. Pages load from this device's loopback
 * server (`session/previewServers.ts`), which forwards them through the
 * backend's `/v2/browser/proxy`. The page is only there while the tab is
 * shown and the app is in the foreground; showing it again loads it anew.
 * No WebSocket (so no dev-server hot reload), and event streams arrive one
 * chunk late.
 */
export function BrowserPane({ backendId, conversationId, scope, itemId, url, visible, workspacePath }: {
  backendId: string;
  conversationId: string;
  /** The conversation's workbench (`workbenchScope`), which remembers the tab's page. */
  scope: string;
  itemId: string;
  /** The page the tab shows, as the backend host names it. */
  url?: string;
  visible: boolean;
  workspacePath: string;
}) {
  const t = useT();
  const notify = useNotify();
  const [hover, selected] = useThemeColors(['warning', 'primary']);
  /** The address being typed; null shows the page's. */
  const [draft, setDraft] = useState<string | null>(null);
  const [inspect, setInspect] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [showPorts, setShowPorts] = useState(false);
  const [portDraft, setPortDraft] = useState('');
  const [storage, setStorage] = useState<PreviewWebStorage | null>(null);
  /** Bumped by every navigation the user asks for, so the same address loads again. */
  const [loadRequest, setLoadRequest] = useState(0);
  const webView = useRef<BrowserWebViewHandle>(null);

  const target = useMemo(() => {
    if (!url) return null;
    try {
      return new URL(url);
    } catch {
      return null;
    }
  }, [url]);
  const targetPort = target ? urlPort(target) : 0;
  const scheme = target?.protocol === 'https:' ? 'https' : 'http';
  const extraPorts = useStore(previewServers.extraPorts, (all) => all[backendId] ?? NO_PORTS);
  const listener = useStore(previewServers.listeners, (all) => (targetPort ? all[`${backendId}\n${targetPort}`] : undefined));
  const running = listener?.phase === 'running';

  useEffect(() => {
    void previewServers.hydrateExtraPorts();
  }, []);

  useEffect(() => {
    let current = true;
    void previewServers.webStorage(backendId).then((mode) => {
      if (current) setStorage(mode);
    });
    return () => { current = false; };
  }, [backendId]);

  // Listeners run while the tab is shown (the session also stops them in the background).
  useEffect(() => {
    if (!visible || !targetPort) return undefined;
    previewServers.retain(itemId, backendId, [
      { port: targetPort, scheme },
      ...extraPorts.filter((port) => port !== targetPort).map((port) => ({ port, scheme: 'http' as const })),
    ]);
    return () => previewServers.release(itemId);
  }, [backendId, extraPorts, itemId, scheme, targetPort, visible]);
  useEffect(() => () => previewServers.release(itemId), [itemId]);

  // A new listener (first start, back from the background, a moved port)
  // loads through the bootstrap again, as does every navigation the user
  // asks for; the page's own navigations only update `url`.
  const loadKey = visible && running && url ? `${listener.generation}:${listener.localPort}:${loadRequest}` : '';
  const [loaded, setLoaded] = useState<{ key: string; uri: string | null }>({ key: '', uri: null });
  if (loaded.key !== loadKey) {
    setLoaded({ key: loadKey, uri: loadKey && url ? previewServers.bootstrapUrl(backendId, url) : null });
    // The picker is per page load.
    setInspect(false);
  }
  const source = loaded.key === loadKey ? loaded.uri : null;

  const navigate = useCallback((input: string) => {
    try {
      const parsed = parseAddress(input).toString();
      setDraft(null);
      workbenchTabs.setUrl(scope, itemId, parsed);
      setLoadRequest((count) => count + 1);
    } catch (error) {
      const key = error instanceof Error ? error.message : '';
      notify({ status: 'danger', title: t(isMessageKey(key) ? key : 'workbench.invalidUrl') });
    }
  }, [itemId, notify, scope, t]);

  const shouldStart = useCallback((next: string, isTopFrame: boolean) => {
    const decision = browserNavigation(next, isTopFrame, (candidate) => previewServers.isLocalPage(backendId, candidate));
    if (decision === 'allow') return true;
    if (decision === 'open') navigate(next);
    else notify({ status: 'warning', title: t('workbench.loopbackOnly') });
    return false;
  }, [backendId, navigate, notify, t]);

  const onOpenWindow = useCallback((next: string) => {
    if (browserNavigation(next, true, () => false) === 'refuse') notify({ status: 'warning', title: t('workbench.loopbackOnly') });
    else navigate(previewServers.targetUrl(backendId, next) ?? next);
  }, [backendId, navigate, notify, t]);

  const onNavigation = useCallback((state: { url: string; canGoBack: boolean }) => {
    setCanGoBack(state.canGoBack);
    const shown = previewServers.targetUrl(backendId, state.url);
    // Bootstrap redirects are not pages.
    if (!shown || new URL(shown).pathname.startsWith('/__todex/')) return;
    workbenchTabs.setUrl(scope, itemId, shown);
  }, [backendId, itemId, scope]);

  const onMessage = useCallback((data: string) => {
    if (!inspect) return;
    const picked = parsePickedMessage(data);
    if (!picked) return;
    const reference = t('workbench.webElement', { tag: picked.tag, id: picked.id ? `#${picked.id}` : '', text: picked.text ? `: ${picked.text}` : '' });
    composerDrafts.append(backendId, conversationId, `${reference}\n`);
    notify({ status: 'success', title: t('workbench.elementAdded') });
  }, [backendId, conversationId, inspect, notify, t]);

  const injectPicker = useCallback(() => {
    webView.current?.inject(pickerScript(inspect ? { hover, selected } : null));
  }, [hover, inspect, selected]);
  useEffect(() => {
    injectPicker();
  }, [injectPicker]);

  const addPort = () => {
    const port = parsePort(portDraft);
    if (port === null) {
      notify({ status: 'danger', title: t('workbench.invalidPort') });
      return;
    }
    previewServers.setExtraPorts(backendId, [...extraPorts, port]);
    setPortDraft('');
  };

  const hasPage = Boolean(source);
  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-1 border-b border-separator-border bg-background-secondary-default px-1">
        {hasPage && canGoBack ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.back')} onPress={() => webView.current?.goBack()}>
            <Icon name="chevron-back" size={20} className="text-foreground-icon-primary" />
          </Button>
        ) : null}
        <Input className="h-8 flex-1">
          <InputField
            value={draft ?? url ?? ''}
            onChangeText={setDraft}
            onBlur={() => setDraft(null)}
            onSubmitEditing={() => navigate(draft ?? url ?? '')}
            placeholder="http://127.0.0.1:..."
            accessibilityLabel={t('workbench.address')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            className="text-caption-1-regular"
          />
        </Input>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.refreshPage')} isDisabled={!hasPage} onPress={() => webView.current?.reload()}>
          <Icon name="refresh" size={18} className="text-foreground-icon-primary" />
        </Button>
        <Button size="icon" variant="ghost" accessibilityLabel={inspect ? t('workbench.exitInspect') : t('workbench.selectElement')} isDisabled={!hasPage} onPress={() => setInspect((current) => !current)}>
          <Icon name="scan-outline" size={18} className={inspect ? 'text-accent-600' : 'text-foreground-icon-primary'} />
        </Button>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.extraPorts')} onPress={() => setShowPorts((current) => !current)}>
          <Icon name="git-network-outline" size={18} className={showPorts || extraPorts.length ? 'text-accent-600' : 'text-foreground-icon-primary'} />
        </Button>
      </View>

      {showPorts ? (
        <View className="gap-2 border-b border-separator-border px-3 py-2">
          <Text variant="caption-1" tone="secondary">{t('workbench.extraPortsHint')}</Text>
          <View className="flex-row flex-wrap items-center gap-1.5">
            {extraPorts.map((port) => (
              <Button key={port} size="sm" variant="secondary" accessibilityLabel={t('workbench.removePort', { port: String(port) })} onPress={() => previewServers.setExtraPorts(backendId, extraPorts.filter((other) => other !== port))}>
                <ButtonText>{String(port)}</ButtonText>
                <Icon name="close" size={13} className="text-foreground-icon-secondary" />
              </Button>
            ))}
            <Input className="h-8 w-24">
              <InputField
                value={portDraft}
                onChangeText={setPortDraft}
                onSubmitEditing={addPort}
                placeholder={t('workbench.portPlaceholder')}
                accessibilityLabel={t('workbench.portPlaceholder')}
                keyboardType="number-pad"
                returnKeyType="done"
                className="text-caption-1-regular"
              />
            </Input>
            <Button size="sm" variant="ghost" onPress={addPort}>
              <ButtonText>{t('workbench.addPort')}</ButtonText>
            </Button>
          </View>
        </View>
      ) : null}

      {listener?.phase === 'failed' ? (
        <Notice status="danger" className="m-2" description={t('workbench.listenFailed', { reason: listener.error })} />
      ) : listener?.moved && running ? (
        <Notice status="warning" className="m-2" description={t('workbench.portMoved', { target: String(listener.targetPort), local: String(listener.localPort) })} />
      ) : null}
      {inspect ? <Text variant="caption-1" tone="secondary" className="px-3 py-1.5">{t('workbench.inspectHint')}</Text> : null}

      {!url ? (
        <View className="flex-1 items-center justify-center gap-2 bg-background-full p-6">
          <Icon name="globe-outline" size={28} className="text-foreground-icon-secondary" />
          <Text variant="body" weight="medium">{t('workbench.browserPreview')}</Text>
          <Text variant="body-2" tone="secondary" className="text-center">
            {t('workbench.browserPreviewHint', { workspace: workspacePath || t('workbench.noWorkspace') })}
          </Text>
        </View>
      ) : source && storage ? (
        <View className="flex-1" accessibilityLabel={t('workbench.webPreview')}>
          <Suspense fallback={<View className="flex-1 items-center justify-center"><Spinner /></View>}>
            <BrowserWebView
              // A new load (or store) gets a new WebView, so history and
              // `incognito` start from the bootstrap.
              key={`${source}\n${storage}`}
              handle={webView}
              uri={source}
              fresh={storage === 'fresh'}
              shouldStart={shouldStart}
              onOpenWindow={onOpenWindow}
              onNavigation={onNavigation}
              onMessage={onMessage}
              onLoadEnd={injectPicker}
            />
          </Suspense>
        </View>
      ) : listener?.phase === 'failed' ? null : (
        <View className="flex-1 items-center justify-center"><Spinner /></View>
      )}
    </View>
  );
}
