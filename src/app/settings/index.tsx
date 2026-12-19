import { Stack, router, type Href } from 'expo-router';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { ScrollView, View } from 'react-native';
import { SettingsScreen as SettingsTemplate, type SettingsGroup, type SettingsScreenCopy } from '@todex/beui/premium/screens/settings-screen';
import { Button } from '@todex/beui/beui/components/button';
import { Dialog } from '../../components/dialog';
import { formatBytes } from '../../components/format';
import { Icon } from '../../components/icon';
import { useNotify } from '../../components/notify';
import { useNotificationSettings } from '../../components/notifications/notification-settings';
import { OptionSheet } from '../../components/settings/option-sheet';
import { Text } from '../../components/text';
import { LOCALE_LABELS, SUPPORTED_LOCALES, useT, type MessageKey } from '../../i18n';
import { appVersion } from '../../platform/app-version';
import { backendLabelColor, isPaired, type BackendProfile } from '../../session/backends';
import {
  TERMINAL_CURSOR_STYLES,
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
  preferences,
  useAppearancePreference,
  useLanguagePreference,
  useTerminalCursorStyle,
  useTerminalFontSize,
  useTerminalShellIntegration,
  useWorkbenchSharing,
  type LanguagePreference,
} from '../../session/preferences';
import { useTerminalKeybar } from '../../session/terminalKeybar';
import { sidebarTree } from '../../session/sidebar';
import { useBackends } from '../../session/useBackends';
import { links } from '../../session/links';
import { historyCache } from '../../session';
import type { HistoryCacheStatus } from '../../session/historyCache';
import { createStore, useStore } from '../../session/store';

/** The web build keeps no history cache: its rows do not show. */
const NO_CACHE = createStore<HistoryCacheStatus>({ enabled: false, conversations: 0, bytes: 0 });

type IconName = ComponentProps<typeof Icon>['name'];

const FONT_SIZES = Array.from({ length: TERMINAL_FONT_SIZE_MAX - TERMINAL_FONT_SIZE_MIN + 1 }, (_, index) => String(TERMINAL_FONT_SIZE_MIN + index));

const glyph = (name: IconName) => <Icon name={name} size={18} className="text-foreground" />;
const dot = (profile: BackendProfile) => <View className="size-3 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />;

const LIST_LAYOUT_LABELS = { byBackend: 'settingsPage.conversationListByBackend', merged: 'settingsPage.conversationListMerged' } as const;
const CURSOR_LABELS = { block: 'settings.terminalCursorBlock', bar: 'settings.terminalCursorBar', underline: 'settings.terminalCursorUnderline' } as const;
const SHARING_LABELS = { conversation: 'settings.shareConversation', workspace: 'settings.shareWorkspace' } as const;
const APPEARANCE_LABELS = { system: 'settings.themeSystem', light: 'settings.themeLight', dark: 'settings.themeDark' } as const;

/** Rows that open another settings page, by row id. */
const LINKS: Record<string, Href> = {
  backends: '/backends',
  mesh: '/settings/mesh',
  appearance: '/settings/appearance',
  terminalKeybar: '/settings/terminal-keybar',
  cli: '/settings/cli',
  accounts: '/settings/accounts',
  smart: '/settings/smart-work-mode',
  agentSsh: '/settings/agent-ssh',
  agentPresets: '/settings/agent-presets',
  agentDesktop: '/settings/agent-desktop',
  agentCalling: '/settings/agent-calling',
  about: '/settings/about',
  features: '/settings/features',
  voiceInput: '/settings/voice-input',
  todexHistory: '/settings/history-cleanup',
};

/**
 * The app's settings (the desktop's `SettingsPanel`, grouped the same way)
 * on beUI Pro's settings screen: a search that filters the rows, then
 * per-device preferences, notifications, the backend connections, the agent
 * pages that act on a backend, and versions. Language, the terminal font
 * size and cursor open a sheet of their choices; the terminal rows are the
 * desktop's `TerminalSettings` (its font family is desktop-only).
 */
export default function SettingsScreen() {
  const t = useT();
  const language = useLanguagePreference();
  const fontSize = useTerminalFontSize();
  const cursorStyle = useTerminalCursorStyle();
  const shellIntegration = useTerminalShellIntegration();
  const keybar = useTerminalKeybar();
  const keybarKeyCount = keybar.rows.reduce((sum, row) => sum + row.length, 0);
  const workbenchSharing = useWorkbenchSharing();
  const appearance = useAppearancePreference();
  const listLayout = useStore(sidebarTree.state, (state) => state.layout);
  const { profiles } = useBackends();
  // Only the backends' versions: the whole status changes far more often, and
  // each change rendered every (animated) row of the screen again.
  const versionKey = useStore(links.statuses, (all) => Object.entries(all).map(([id, status]) => `${id}\t${status?.version?.version ?? ''}\t${status?.version?.transcription ?? ''}`).join('\n'));
  const { versions, hasTranscriptionBackend } = useMemo(() => {
    const map = new Map<string, string>();
    let transcription = false;
    for (const line of versionKey.split('\n')) {
      const [id = '', version = '', flag = ''] = line.split('\t');
      if (id) map.set(id, version);
      if (flag === '1') transcription = true;
    }
    return { versions: map, hasTranscriptionBackend: transcription };
  }, [versionKey]);
  const notify = useNotificationSettings();
  const [picking, setPicking] = useState<'language' | 'fontSize' | 'cursorStyle' | 'listLayout' | 'workbenchSharing' | null>(null);
  const cache = useStore(historyCache?.status ?? NO_CACHE);
  const [clearing, setClearing] = useState(false);
  const notice = useNotify();
  useEffect(() => {
    void historyCache?.load();
  }, []);
  const cacheFailed = () => notice({ status: 'danger', title: t('historyCache.failed') });
  const languages: { id: LanguagePreference; label: string }[] = [
    { id: 'system', label: t('common.language.auto') },
    ...SUPPORTED_LOCALES.map((id) => ({ id, label: LOCALE_LABELS[id] })),
  ];
  const agents: { id: string; icon: IconName; title: MessageKey; description: MessageKey }[] = [
    { id: 'cli', icon: 'terminal-outline', title: 'app.cliManager', description: 'settingsPage.cliHint' },
    { id: 'accounts', icon: 'key-outline', title: 'cliPage.tabAccounts', description: 'settingsPage.accountsHint' },
    { id: 'smart', icon: 'sparkles-outline', title: 'smart.title', description: 'settingsPage.smartWorkModeHint' },
    { id: 'agentPresets', icon: 'people-outline', title: 'agentPresets.title', description: 'agentPresets.description' },
    { id: 'agentSsh', icon: 'shield-checkmark-outline', title: 'settingsPage.agentSsh', description: 'settingsPage.agentSshHint' },
    { id: 'agentDesktop', icon: 'desktop-outline', title: 'agentDesktop.title', description: 'settingsPage.agentDesktopHint' },
    { id: 'agentCalling', icon: 'git-network-outline', title: 'agentCalling.title', description: 'settingsPage.agentCallingHint' },
  ];
  const paired = profiles.filter(isPaired);
  // A row's hint is not shown; it is what a search also matches.
  const words = (key: MessageKey) => [t(key).toLowerCase()];
  const groups: SettingsGroup[] = [
    {
      id: 'general',
      title: t('settings.general'),
      rows: [
        { id: 'language', kind: 'value', icon: 'globe', glyph: glyph('language-outline'), title: t('common.language'), value: languages.find((item) => item.id === language)?.label ?? language, keywords: words('settingsPage.languageHint') },
        { id: 'appearance', kind: 'value', icon: 'moon', glyph: glyph('contrast-outline'), title: t('settings.appearance'), value: t(APPEARANCE_LABELS[appearance]), keywords: words('settings.themeHint') },
        { id: 'listLayout', kind: 'value', icon: 'globe', glyph: glyph('list-outline'), title: t('settingsPage.conversationListLayout'), value: t(LIST_LAYOUT_LABELS[listLayout]), keywords: words('settingsPage.conversationListLayoutHint') },
        // The desktop's "Right panel" group: the phone's workbench.
        { id: 'workbenchSharing', kind: 'value', icon: 'globe', glyph: glyph('browsers-outline'), title: t('settings.asideSharing'), value: t(SHARING_LABELS[workbenchSharing]), keywords: [...words('settings.aside'), ...words('settings.shareWorkspaceHint'), ...words('settings.shareConversationHint')] },
        { id: 'features', kind: 'link', icon: 'globe', glyph: glyph('apps-outline'), title: t('settings.features'), keywords: [...words('settings.featuresNote'), ...words('sidebar.terminal'), ...words('sidebar.kanban'), ...words('sidebar.arrange'), ...words('schedule.feature')] },
        ...(hasTranscriptionBackend ? [
          { id: 'voiceInput', kind: 'link' as const, icon: 'globe' as const, glyph: glyph('mic-outline'), title: t('voice.title'), keywords: [...words('voice.description'), ...words('voice.service')] },
        ] : []),
        { id: 'fontSize', kind: 'value', icon: 'globe', glyph: glyph('text-outline'), title: t('settingsPage.terminalFontSize'), value: String(fontSize) },
        { id: 'cursorStyle', kind: 'value', icon: 'globe', glyph: glyph('code-working-outline'), title: t('settingsPage.terminalCursor'), value: t(CURSOR_LABELS[cursorStyle]) },
        { id: 'shellIntegration', kind: 'switch', icon: 'globe', glyph: glyph('terminal-outline'), title: t('settings.terminalShellIntegration'), on: shellIntegration, keywords: words('settings.terminalShellIntegrationHint') },
        { id: 'terminalKeybar', kind: 'value', icon: 'globe', glyph: glyph('keyboard-outline'), title: t('settingsPage.terminalKeybar'), value: t('terminalKeybar.summary', { rows: keybar.rows.length, keys: keybarKeyCount }), keywords: words('settingsPage.terminalKeybarHint') },
        ...(historyCache ? [
          { id: 'historyCache', kind: 'switch' as const, icon: 'cloud' as const, glyph: glyph('layers-outline'), title: t('historyCache.title'), on: cache.enabled, keywords: words('historyCache.hint') },
          {
            id: 'historyCacheStored', kind: 'value' as const, icon: 'cloud' as const, glyph: glyph('trash-outline'), title: t('historyCache.stored'),
            value: !cache.enabled ? t('historyCache.off') : cache.conversations ? t('historyCache.usage', { count: cache.conversations, size: formatBytes(cache.bytes) }) : t('historyCache.empty'),
            readOnly: !cache.enabled || !cache.conversations,
          },
        ] : []),
        // The desktop's General → TodeX conversations: the backend's own history, beside the device's cache.
        { id: 'todexHistory', kind: 'link', icon: 'cloud', glyph: glyph('time-outline'), title: t('cleanup.todexTitle'), keywords: [...words('settings.todexHistoryEntry'), ...words('cleanup.autoTitle')] },
      ],
    },
    {
      id: 'notifications',
      title: t('settings.notifications'),
      rows: [
        { id: 'notify', kind: 'switch', icon: 'bell', glyph: glyph('notifications-outline'), title: t('settings.notifyTaskDone'), on: notify.enabled, disabled: notify.busy, keywords: words('settings.notifyTaskDoneHint') },
        ...(notify.background ? [{ id: 'notifyBackground', kind: 'switch' as const, icon: 'bell' as const, glyph: glyph('radio-outline'), title: t('settingsPage.notifyBackground'), on: notify.backgroundOn, disabled: !notify.enabled, keywords: words('settingsPage.notifyBackgroundHint') }] : []),
        ...(notify.liveActivity ? [{ id: 'liveActivity', kind: 'switch' as const, icon: 'bell' as const, glyph: glyph('pulse-outline'), title: t('settingsPage.liveActivity'), on: notify.liveActivityOn, keywords: words('settingsPage.liveActivityHint') }] : []),
      ],
    },
    {
      id: 'connections',
      title: t('settings.groupConnections'),
      rows: [
        { id: 'backends', kind: 'link', icon: 'cloud', glyph: glyph('server-outline'), title: t('settings.backendConnections'), keywords: words('settings.backendListHint') },
        { id: 'mesh', kind: 'link', icon: 'cloud', glyph: glyph('people-outline'), title: t('mesh.title'), keywords: words('mesh.emptyHint') },
      ],
    },
    {
      id: 'agents',
      title: t('settings.groupAgents'),
      rows: agents.map((item) => ({ id: item.id, kind: 'link' as const, icon: 'star' as const, glyph: glyph(item.icon), title: t(item.title), keywords: words(item.description) })),
    },
    {
      id: 'about',
      title: t('app.about'),
      rows: [
        { id: 'appVersion', kind: 'value', readOnly: true, icon: 'help', glyph: glyph('information-circle-outline'), title: t('settingsPage.appVersion'), value: appVersion() || t('about.notLoaded') },
        ...paired.map((profile) => ({
          id: `backend:${profile.id}`, kind: 'value' as const, readOnly: true, icon: 'cloud' as const, glyph: dot(profile),
          title: profile.name, value: versions.get(profile.id) || t('about.notLoaded'), keywords: [profile.serverUrl.toLowerCase()],
        })),
        { id: 'about', kind: 'link', icon: 'help', glyph: glyph('server-outline'), title: t('app.about'), keywords: [...words('about.dataDir'), ...words('about.projectUrl')] },
      ],
    },
  ];
  const copy = useMemo<SettingsScreenCopy>(() => ({
    // The native header carries the title.
    title: '',
    search: t('settingsPage.search'),
    clearSearch: t('sidebar.clearSearch'),
    accountHint: '',
    empty: (query) => t('settingsPage.noMatch', { query }),
    emptyHint: t('settingsPage.noMatchHint'),
    logOut: '',
    version: '',
  }), [t]);
  return (
    <>
      <Stack.Screen options={{ title: t('app.settings') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" className="flex-1 bg-background" contentContainerClassName="gap-4 p-4 pb-10">
        <SettingsTemplate
          account={null}
          groups={groups}
          copy={copy}
          onToggle={(id) => {
            if (id === 'notify') notify.toggle();
            else if (id === 'historyCache') void historyCache?.setEnabled(!cache.enabled).catch(cacheFailed);
            else if (id === 'notifyBackground') notify.toggleBackground();
            else if (id === 'liveActivity') notify.toggleLiveActivity();
            else if (id === 'shellIntegration') preferences.setTerminalShellIntegration(!shellIntegration);
          }}
          onRowPress={(id) => {
            if (id === 'language' || id === 'fontSize' || id === 'cursorStyle' || id === 'listLayout' || id === 'workbenchSharing') setPicking(id);
            else if (id === 'historyCacheStored') setClearing(true);
            else if (LINKS[id]) router.push(LINKS[id]);
          }}
        />
        {notify.refusal}
        {notify.hint ? <Text size="xs" className="px-1 text-muted">{notify.hint}</Text> : null}
        {historyCache ? <Text size="xs" className="px-1 text-muted">{t('historyCache.hint')}</Text> : null}
      </ScrollView>
      <Dialog
        isOpen={clearing}
        onClose={() => setClearing(false)}
        title={t('historyCache.confirmTitle')}
        description={t('historyCache.confirmBody')}
        actions={(
          <>
            <Button variant="outline" onPress={() => setClearing(false)}>{t('common.cancel')}</Button>
            <Button variant="destructive" onPress={() => { setClearing(false); void historyCache?.clearAll().catch(cacheFailed); }}>{t('historyCache.clear')}</Button>
          </>
        )}
      />
      {picking === 'language' ? (
        <OptionSheet title={t('common.language')} value={language} options={languages} onChange={(next) => preferences.setLanguage(next)} onClose={() => setPicking(null)} />
      ) : null}
      {picking === 'listLayout' ? (
        <OptionSheet
          title={t('settingsPage.conversationListLayout')}
          value={listLayout}
          options={(['byBackend', 'merged'] as const).map((id) => ({ id, label: t(LIST_LAYOUT_LABELS[id]) }))}
          onChange={(next) => sidebarTree.setLayout(next)}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {picking === 'workbenchSharing' ? (
        <OptionSheet
          title={t('settings.asideSharing')}
          value={workbenchSharing}
          options={(['conversation', 'workspace'] as const).map((id) => ({ id, label: t(SHARING_LABELS[id]) }))}
          onChange={(next) => preferences.setWorkbenchSharing(next)}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {picking === 'fontSize' ? (
        <OptionSheet title={t('settingsPage.terminalFontSize')} value={String(fontSize)} options={FONT_SIZES.map((size) => ({ id: size, label: size }))} onChange={(next) => preferences.setTerminalFontSize(Number(next))} onClose={() => setPicking(null)} />
      ) : null}
      {picking === 'cursorStyle' ? (
        <OptionSheet
          title={t('settingsPage.terminalCursor')}
          value={cursorStyle}
          options={TERMINAL_CURSOR_STYLES.map((id) => ({ id, label: t(CURSOR_LABELS[id]) }))}
          onChange={(next) => preferences.setTerminalCursorStyle(next)}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </>
  );
}
