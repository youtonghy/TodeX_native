import type { AgentDesktopSettings } from '@todex/protocol/agentDesktop';
import { isNotFoundError } from '@todex/protocol/ssh';
import type { V2ApiClient } from '@todex/protocol/v2';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { settingsPollInterval, type ToolSummary } from '../../session/agentDesktopSettings';
import { preferences, useLiveViewPlacements, type LiveViewPlacement, type LiveViewTool } from '../../session/preferences';
import { useForeground } from '../agent-desktop/use-foreground';
import { ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Button, ButtonText } from '../ui/button';
import { Text } from '../ui/text';
import type { PanelBackend } from './backend-scope';
import { SelectMenu } from './select-menu';

export type AgentDesktopSettingsState = {
  /** `undefined` while loading; `null` on a backend without desktop tools (404). */
  settings: AgentDesktopSettings | null | undefined;
  /** Why the first read failed; later failures keep the last settings. */
  loadError: string | null;
  saving: boolean;
  retry: () => void;
  /** Runs a write that answers with the new settings; a failure is toasted. */
  save: (work: (api: V2ApiClient) => Promise<AgentDesktopSettings>) => Promise<void>;
};

/**
 * The picked backend's `GET /v2/agent-desktop`, read while the page is shown
 * and the app is in the foreground: every 5 s, every 1.5 s while the host
 * grants a permission or a download runs (the desktop's
 * `BackendDesktopSettings` polling).
 */
export function useAgentDesktopSettings(backend: PanelBackend): AgentDesktopSettingsState {
  const t = useT();
  const notify = useNotify();
  const { api, open } = backend;
  const foreground = useForeground();
  const [focused, setFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  const [settings, setSettings] = useState<AgentDesktopSettings | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const interval = settingsPollInterval(settings);

  useEffect(() => {
    const client = open && focused && foreground ? api() : null;
    if (!client) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const next = await client.getAgentDesktop();
        if (!alive) return;
        setSettings(next);
        setLoadError(null);
      } catch (error) {
        if (!alive) return;
        // A transient failure keeps the last known settings; only a backend
        // without desktop tools clears them.
        if (isNotFoundError(error)) setSettings(null);
        else setLoadError(error instanceof Error ? error.message : String(error));
      }
      if (alive) timer = setTimeout(() => { void load(); }, interval);
    };
    void load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [api, open, focused, foreground, interval, attempt]);

  const save = useCallback(async (work: (api: V2ApiClient) => Promise<AgentDesktopSettings>) => {
    const client = api();
    if (!client) return;
    setSaving(true);
    try {
      setSettings(await work(client));
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('agentDesktop.saveFailed') });
    } finally {
      setSaving(false);
    }
  }, [api, notify, t]);

  return { settings, loadError, saving, retry: () => setAttempt((count) => count + 1), save };
}

/**
 * A tool page exists only while the tools are on: turning them off (here or
 * on another client) or a backend without them goes back to the overview,
 * as the desktop's subpages do.
 */
export function useLeaveWhenOff(settings: AgentDesktopSettings | null | undefined): void {
  const off = settings === null || settings?.enabled === false;
  useEffect(() => {
    if (off && router.canGoBack()) router.back();
  }, [off]);
}

/** Loading, a first read that failed, or a backend without desktop tools. */
export function SettingsStatus({ state }: { state: AgentDesktopSettingsState }) {
  const t = useT();
  if (state.settings === null) return <Notice status="warning" description={t('agentDesktop.unsupported')} />;
  if (state.settings === undefined && state.loadError) {
    return (
      <Notice status="danger" description={state.loadError}>
        <View className="flex-row">
          <Button size="sm" variant="secondary" onPress={state.retry}><ButtonText>{t('settings.retry')}</ButtonText></Button>
        </View>
      </Notice>
    );
  }
  return null;
}

/** A row's full description; `ListGroupItem` cuts string descriptions at two lines. */
export function RowHint({ children, tone }: { children: string; tone?: 'danger' }) {
  return <Text size="sm" className={tone === 'danger' ? 'text-destructive' : 'text-muted-foreground'}>{children}</Text>;
}

export function SummaryTag({ summary }: { summary: ToolSummary }) {
  const t = useT();
  const label = summary.label === 'agentDesktop.statusDownloading' ? t(summary.label, { progress: summary.progress }) : t(summary.label);
  return <Tag tone={summary.tone}>{label}</Tag>;
}

/** Where one tool's live view shows on this device (the desktop's `LiveViewPlacementSetting`). */
export function LiveViewPlacementRow({ tool }: { tool: LiveViewTool }) {
  const t = useT();
  const placements = useLiveViewPlacements();
  const options: { id: LiveViewPlacement; label: string }[] = [
    { id: 'workbench', label: t('agentDesktop.placementWorkbench') },
    { id: 'composer', label: t('agentDesktop.placementComposer') },
  ];
  return (
    <ListGroupItem
      title={t('agentDesktop.placement')}
      description={<RowHint>{t('agentDesktop.placementHint')}</RowHint>}
      suffix={<SelectMenu label={t('agentDesktop.placement')} value={placements[tool]} options={options} onChange={(next) => preferences.setLiveView(tool, next)} />}
    />
  );
}
