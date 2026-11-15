import type { DesktopComputerState } from '@todex/protocol/conversationRuntime';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useT } from '../../i18n';
import { pollFrames } from '../../session/framePoller';
import { links } from '../../session/links';
import { Icon } from '../icon';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Card } from '../ui/card';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { LiveImage, latestShotId, useAgentShot } from './live-image';
import { useForeground } from './use-foreground';

/** How long "waiting for the host" may end without a session before the view says it did not start (the session event follows the grant). */
const NOT_STARTED_DELAY_MS = 2000;

type Outcome = 'ended' | 'notStarted' | null;

/**
 * How the conversation's last use of the computer ended, as seen while the
 * view was shown: a session that stopped (done, idle, Stop, revoked on the
 * host), or a host confirmation that ended without a session (declined,
 * cancelled, or the screen was busy; the tool call says which). The runtime
 * keeps only `active` / `awaitingHost`, so this follows their changes; a
 * confirmation that ended waits `NOT_STARTED_DELAY_MS` for its session.
 */
function useOutcome(active: boolean, awaiting: boolean): [Outcome, () => void] {
  const [tracked, setTracked] = useState<{ active: boolean; awaiting: boolean; outcome: Outcome | 'settling' }>({ active, awaiting, outcome: null });
  if (tracked.active !== active || tracked.awaiting !== awaiting) {
    const outcome = active || awaiting ? null : tracked.active ? 'ended' : tracked.awaiting ? 'settling' : tracked.outcome;
    setTracked({ active, awaiting, outcome });
  }
  const settling = tracked.outcome === 'settling';
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => {
      setTracked((current) => (current.outcome === 'settling' ? { ...current, outcome: 'notStarted' } : current));
    }, NOT_STARTED_DELAY_MS);
    return () => clearTimeout(timer);
  }, [settling]);
  const dismiss = () => setTracked((current) => ({ ...current, outcome: null }));
  return [tracked.outcome === 'settling' ? null : tracked.outcome, dismiss];
}

/**
 * Computer Use's live view: while the agent controls the backend computer's
 * screen, its live frame (`GET …/agent-desktop/frame`, polled about three
 * times a second while shown and in the foreground), else the latest
 * screenshot; the latest action and Stop, which revokes the conversation's
 * grant. Before the first grant it says the person at the host must allow it
 * (only they can: the backend asks there, never on a client). Ported from
 * the desktop's `ComputerLiveView`: `card` sits above the composer (shown
 * only while in use, foldable, then a dismissible note on how it ended),
 * `pane` fills the workbench's Computer Use tab.
 */
export function ComputerLiveView({ backendId, conversationId, state, variant }: {
  backendId: string;
  conversationId: string;
  state: DesktopComputerState | undefined;
  variant: 'card' | 'pane';
}) {
  const t = useT();
  const notify = useNotify();
  const foreground = useForeground();
  const [collapsed, setCollapsed] = useState(false);
  const [frame, setFrame] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const active = Boolean(state?.active);
  const awaiting = Boolean(state?.awaitingHost) && !active;
  const [outcome, dismiss] = useOutcome(active, awaiting);
  const actions = state?.actions ?? [];
  const latest = actions[actions.length - 1];
  const device = state?.deviceName || t('computerLive.host');
  const expanded = variant === 'pane' || !collapsed;
  const shot = useAgentShot(backendId, conversationId, latestShotId(actions), expanded && !frame && (active || variant === 'pane'));

  useEffect(() => {
    if (!active || !expanded || !foreground) return;
    const api = links.link(backendId)?.api();
    if (!api) return;
    const stop = pollFrames({
      load: () => api.getComputerFrame(conversationId),
      onFrame: (next) => setFrame(next.dataUrl),
      // 404 until the conversation holds the screen: fall back to the screenshot.
      onError: () => setFrame(null),
    });
    return () => {
      stop();
      // The next session starts from its own first frame.
      setFrame(null);
    };
  }, [active, backendId, expanded, conversationId, foreground]);

  const stop = async () => {
    const api = links.link(backendId)?.api();
    if (!api) return;
    setStopping(true);
    try {
      await api.revokeAgentDesktop(conversationId, 'screen');
    } catch {
      notify({ status: 'danger', title: t('computerLive.stopFailed') });
    } finally {
      setStopping(false);
    }
  };

  const awaitingRow = (
    <View className="flex-row items-center gap-2">
      <Spinner size="small" />
      <Text size="sm" className="flex-1">{t('computerLive.awaitingHost', { device })}</Text>
    </View>
  );
  const outcomeText = outcome === 'notStarted' ? t('computerLive.notStarted', { device }) : t('computerLive.ended', { device });
  const stopButton = active ? (
    <Button size="sm" variant="outline" isDisabled={stopping} onPress={() => { void stop(); }}>
      {stopping ? <ButtonSpinner /> : null}
      <ButtonText>{t('computerLive.stop')}</ButtonText>
    </Button>
  ) : null;
  const subtitle = latest ? `${latest.summary}${latest.app ? ` · ${latest.app}` : ''}` : '';
  const view = frame ? <LiveImage uri={frame} label={t('computerLive.frame')} />
    : shot ? <LiveImage uri={shot} label={t('computerLive.screenshot')} />
      : active ? (
        <View className="flex-row items-center gap-2">
          <Spinner size="small" />
          <Text size="sm" className="text-muted-foreground">{t('computerLive.waiting')}</Text>
        </View>
      ) : null;

  if (variant === 'pane') {
    return (
      <View className="flex-1">
        <View className="min-h-11 flex-row items-center gap-2 border-b border-border px-3 py-1.5">
          <View className="min-w-0 flex-1">
            <Text size="sm" numberOfLines={1}>{t('computerLive.title', { device })}</Text>
            {subtitle ? <Text size="xs" numberOfLines={1} className="text-muted-foreground">{subtitle}</Text> : null}
          </View>
          {frame ? <Tag tone="success">{t('computerLive.live')}</Tag> : null}
          {stopButton}
        </View>
        <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3">
          {awaiting ? awaitingRow : null}
          {!active && !awaiting ? <Text size="sm" className="text-muted-foreground">{outcomeText}</Text> : null}
          {view}
          {latest && !latest.ok && latest.error ? <Text size="xs" className="text-destructive" selectable>{latest.error.message}</Text> : null}
        </ScrollView>
      </View>
    );
  }

  if (awaiting) return <Card size="sm">{awaitingRow}</Card>;
  if (!active) {
    if (!outcome) return null;
    return (
      <Card size="sm" className="flex-row items-center gap-2">
        <Icon name={outcome === 'notStarted' ? 'alert-circle-outline' : 'checkmark-circle-outline'} size={16} className="text-muted-foreground" />
        <Text size="sm" className="flex-1 text-muted-foreground">{outcomeText}</Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('computerLive.dismiss')} onPress={dismiss}>
          <Icon name="close" size={16} className="text-muted-foreground" />
        </Button>
      </Card>
    );
  }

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
            <Text size="sm" numberOfLines={1} className="font-medium">{t('computerLive.title', { device })}</Text>
            {subtitle ? <Text size="xs" numberOfLines={1} className="text-muted-foreground">{subtitle}</Text> : null}
          </View>
        </Pressable>
        {frame ? <Tag tone="success">{t('computerLive.live')}</Tag> : null}
        {stopButton}
      </View>
      {!collapsed ? view : null}
    </Card>
  );
}
