import type { DesktopBrowserState } from '@todex/protocol/conversationRuntime';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useT } from '../../i18n';
import { agentBrowser } from '../../session';
import { links } from '../../session/links';
import { useStore } from '../../session/store';
import { Icon } from '../icon';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Card } from '../ui/card';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { LiveImage, latestShotId, useAgentShot } from './live-image';
import { useForeground } from './use-foreground';

/**
 * "Browser use": the agent's browser tab on the backend's computer, live
 * while shown (`agentBrowser.watch`, about 15 frames a second at most, the
 * newest only), else the latest screenshot the agent took; the page, the
 * latest action and Stop, which revokes the conversation's browser grant.
 * Ported from the desktop's `AgentBrowserLiveView`: `pane` fills the
 * workbench's tab (mounted only while that tab is the active one, so a
 * hidden pane streams nothing), `card` sits above the composer while the
 * tab is open, foldable. Either streams only while expanded and the app is
 * in the foreground.
 */
export function AgentBrowserLiveView({ backendId, conversationId, state, variant }: {
  backendId: string;
  conversationId: string;
  state: DesktopBrowserState | undefined;
  variant: 'card' | 'pane';
}) {
  const t = useT();
  const notify = useNotify();
  const foreground = useForeground();
  const [collapsed, setCollapsed] = useState(false);
  const [stopping, setStopping] = useState(false);
  const view = useStore(agentBrowser.views, (all) => all[`${backendId}\n${conversationId}`]);
  const expanded = variant === 'pane' || !collapsed;
  const tabOpen = state?.tabOpen === true && !view?.closed;
  const streaming = expanded && foreground && (variant === 'pane' || tabOpen);
  useEffect(() => (streaming ? agentBrowser.watch(backendId, conversationId) : undefined), [backendId, conversationId, streaming]);

  const actions = state?.actions ?? [];
  const latest = actions[actions.length - 1];
  const frame = streaming ? view?.frame ?? null : null;
  const shot = useAgentShot(backendId, conversationId, latestShotId(actions), expanded && !frame);
  const page = latest?.title || latest?.url || '';

  const stop = async () => {
    const api = links.link(backendId)?.api();
    if (!api) return;
    setStopping(true);
    try {
      await api.revokeAgentDesktop(conversationId, 'browser');
    } catch {
      notify({ status: 'danger', title: t('agentBrowser.stopFailed') });
    } finally {
      setStopping(false);
    }
  };

  const stopButton = state?.tabOpen ? (
    <Button size="sm" variant="outline" isDisabled={stopping} onPress={() => { void stop(); }}>
      {stopping ? <ButtonSpinner /> : null}
      <ButtonText>{t('agentBrowser.stop')}</ButtonText>
    </Button>
  ) : null;
  const image = frame ? (
    <LiveImage uri={frame.uri} width={frame.width} height={frame.height} label={t('agentBrowser.frame')} />
  ) : shot ? (
    <LiveImage uri={shot} label={t('agentBrowser.screenshot')} />
  ) : !tabOpen ? (
    <Text size="sm" className="text-muted-foreground">{t('agentBrowser.closed')}</Text>
  ) : (
    <View className="flex-row items-center gap-2">
      <Spinner size="small" />
      <Text size="sm" className="text-muted-foreground">{t('agentBrowser.waiting')}</Text>
    </View>
  );

  if (variant === 'card') {
    // Above the composer only while the agent has its tab open (the desktop's card).
    if (!tabOpen) return null;
    return (
      <Card size="sm" className="gap-2">
        <View className="flex-row items-center gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={collapsed ? t('computerLive.expand') : t('computerLive.collapse')}
            accessibilityState={{ expanded: !collapsed }}
            onPress={() => setCollapsed((value) => !value)}
            className="min-w-0 flex-1 flex-row items-center gap-2"
          >
            <Icon name={collapsed ? 'chevron-forward' : 'chevron-down'} size={14} className="text-muted-foreground" />
            <View className="min-w-0 flex-1">
              <Text size="sm" numberOfLines={1} className="font-medium">{page || t('agentBrowser.title')}</Text>
              {latest ? <Text size="xs" numberOfLines={1} className={latest.ok ? 'text-muted-foreground' : 'text-destructive'}>{latest.summary}</Text> : null}
            </View>
          </Pressable>
          {frame ? <Tag tone="success">{t('agentBrowser.live')}</Tag> : null}
          {stopButton}
        </View>
        {!collapsed ? image : null}
      </Card>
    );
  }

  return (
    <View className="flex-1">
      <View className="min-h-11 flex-row items-center gap-2 border-b border-border px-3 py-1.5">
        <View className="min-w-0 flex-1">
          <Text size="sm" numberOfLines={1}>{page || t('agentBrowser.title')}</Text>
          {state?.deviceName ? <Text size="xs" numberOfLines={1} className="text-muted-foreground">{t('agentBrowser.host', { host: state.deviceName })}</Text> : null}
        </View>
        {frame ? <Tag tone="success">{t('agentBrowser.live')}</Tag> : null}
        {stopButton}
      </View>
      <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3">
        {image}
        {latest ? (
          <Text size="xs" className={latest.ok ? 'text-muted-foreground' : 'text-destructive'} selectable>
            {[latest.summary, latest.error?.message].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        {latest?.url && latest.url !== page ? <Text size="xs" className="font-mono text-muted-foreground" selectable>{latest.url}</Text> : null}
      </ScrollView>
    </View>
  );
}
