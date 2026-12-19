// Must run before anything imports the protocol layer: its modules create
// TextDecoders and read crypto at load time.
import '../platform/polyfills';
import { perfNote, perfTime, usePerfCommits } from '../dev/jsBlockProbe';

import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type Theme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LogBox, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardController, KeyboardProvider } from 'react-native-keyboard-controller';
import { useEffect, useMemo, type ReactNode } from 'react';
import { useCSSVariable, useUniwind } from 'uniwind';
import '../../global.css';
import { AppProviders } from '../components/app-providers';
import { AppShortcuts } from '../components/layout/app-shortcuts';
import { SidebarToggle, SplitLayout, useSidebarVisible } from '../components/layout/split-layout';
import { NotificationBridge } from '../components/notifications/notification-bridge';
import { MeshNoticeBridge } from '../components/mesh/mesh-notice-bridge';
import { useT } from '../i18n';
import { backends } from '../session/backends';
import { preferences } from '../session/preferences';
import { terminalKeybar } from '../session/terminalKeybar';
import { smartWorkMode } from '../session/smartWorkMode';
import { providerQuotaCache } from '../session/quota';
import { arrangeDurations, startSession, usageLog } from '../session';
import { sidebar, sidebarTree } from '../session/sidebar';
import { workbenchLayout } from '../session/workbenchLayout';
import { homeLayout } from '../session/homeLayout';
import { notificationFeed } from '../session/notificationFeed';
import { useStore } from '../session/store';
import { useBackends } from '../session/useBackends';

// @gorhom/bottom-sheet 5.2.14 (the latest, under components/bottom-sheet.tsx) passes
// dependency arrays to Reanimated hooks, which Reanimated 4 ignores on native
// and warns about once per call site. Harmless; kept out of the LogBox overlay
// (the console still prints it) until the sheet stops passing them.
LogBox.ignoreLogs(['[Reanimated] Dependencies should only be used on the web']);

/**
 * How long after the first frame the iOS keyboard is preloaded (a hidden text
 * field takes focus and lets it go, so the first real focus does not wait for
 * the keyboard's views). `KeyboardProvider` does it on mount by default, which
 * held the main thread for about 210 ms right after the first frame on the iOS
 * simulator: JS timers and touches waited, and so did the cached list (its
 * keychain reads). Later, the start-up's own work is mostly done; an input
 * focused before then loads the keyboard as iOS normally does. No-op on Android.
 */
const KEYBOARD_PRELOAD_DELAY_MS = 2500;

/** Native headers and screen backgrounds in the theme's colours, light or dark. */
function NavigationTheme({ children }: { children: ReactNode }) {
  const { theme } = useUniwind();
  const colors = useCSSVariable(['--color-background', '--color-foreground', '--color-border', '--color-primary']);
  const [background, foreground, border, primary] = colors.map((color) => (typeof color === 'string' ? color : undefined));
  const value = useMemo<Theme>(() => {
    const base = theme === 'dark' ? DarkTheme : DefaultTheme;
    const { colors: fallback } = base;
    return {
      ...base,
      colors: {
        ...fallback,
        background: background ?? fallback.background,
        card: background ?? fallback.card,
        text: foreground ?? fallback.text,
        border: border ?? fallback.border,
        primary: primary ?? fallback.primary,
      },
    };
  }, [theme, background, foreground, border, primary]);
  return <ThemeProvider value={value}>{children}</ThemeProvider>;
}

/**
 * The navigation stack. Beside the wide layout's sidebar, the sidebar is how one
 * moves between conversations: the chat has no back button, and the home and chat
 * headers offer to bring back a collapsed sidebar.
 */
function Screens() {
  const t = useT();
  const withSidebar = useSidebarVisible();
  const collapsed = useStore(sidebar.collapsed);
  const toggle = withSidebar && collapsed ? { headerLeft: () => <SidebarToggle /> } : {};
  return (
    // freezeOnBlur: a screen under another stops rendering until it shows again
    // (the conversation list under a chat would otherwise follow every
    // streamed event); its stores keep updating and it catches up at once.
    <Stack screenOptions={{ headerBackTitle: t('common.back'), headerShadowVisible: false, freezeOnBlur: true }}>
      <Stack.Screen name="index" options={toggle} />
      <Stack.Screen name="c/[backendId]/[conversationId]" options={withSidebar ? { headerBackVisible: false, ...toggle } : {}} />
      <Stack.Screen name="welcome" options={{ headerShown: false }} />
      <Stack.Screen name="backends/scan" options={{ presentation: 'modal', title: t('scan.title') }} />
    </Stack>
  );
}

export default function RootLayout() {
  const { hydrated } = useBackends();
  useEffect(() => {
    // Each store's read noted for the JS block probe: each one that lands updates its readers.
    const hydrated = (name: string) => () => perfNote(`hydrated ${name}`);
    void backends.hydrate().then(() => { perfNote('hydrated backends'); perfTime('start session', startSession); });
    void sidebar.hydrate().then(hydrated('sidebar'));
    void sidebarTree.hydrate().then(hydrated('sidebar tree'));
    void workbenchLayout.hydrate().then(hydrated('workbench layout'));
    void homeLayout.hydrate().then(hydrated('home layout'));
    void usageLog.hydrate().then(hydrated('usage log'));
    void notificationFeed.hydrate().then(hydrated('notification feed'));
    void preferences.hydrate().then(hydrated('preferences'));
    void terminalKeybar.hydrate().then(hydrated('terminal keybar'));
    void smartWorkMode.hydrate().then(hydrated('smart work mode'));
    void arrangeDurations.hydrate().then(hydrated('arrange durations'));
    void providerQuotaCache.hydrate().then(hydrated('provider quotas'));
  }, []);
  usePerfCommits('root');
  // The probe's mark for the first frame with content (everything before it is start-up).
  useEffect(() => { if (hydrated) perfNote('app first frame'); }, [hydrated]);
  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => perfTime('keyboard preload', () => KeyboardController.preload()), KEYBOARD_PRELOAD_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hydrated]);
  if (!hydrated) return null;

  return (
    <GestureHandlerRootView style={styles.root}>
      <KeyboardProvider preload={false}>
        <AppProviders>
          <StatusBar style="auto" />
          <NavigationTheme>
            <SplitLayout>
              <Screens />
              <NotificationBridge />
              <MeshNoticeBridge />
              <AppShortcuts />
            </SplitLayout>
          </NavigationTheme>
        </AppProviders>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
