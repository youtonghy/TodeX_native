// Must run before anything imports the protocol layer: its modules create
// TextDecoders and read crypto at load time.
import '../platform/polyfills';

import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type Theme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LogBox, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { useEffect, useMemo, type ReactNode } from 'react';
import { useCSSVariable, useUniwind } from 'uniwind';
import '../../global.css';
import { GluestackUIProvider } from '../components/ui/gluestack-ui-provider';
import { SidebarToggle, SplitLayout, useSidebarVisible } from '../components/layout/split-layout';
import { NotificationBridge } from '../components/notifications/notification-bridge';
import { useT } from '../i18n';
import { backends } from '../session/backends';
import { preferences } from '../session/preferences';
import { startSession, usageLog } from '../session';
import { sidebar, sidebarTree } from '../session/sidebar';
import { workbenchLayout } from '../session/workbenchLayout';
import { homeLayout } from '../session/homeLayout';
import { useStore } from '../session/store';
import { useBackends } from '../session/useBackends';

// @gorhom/bottom-sheet 5.2.14 (the latest, under components/ui/bottomsheet) passes
// dependency arrays to Reanimated hooks, which Reanimated 4 ignores on native
// and warns about once per call site. Harmless; kept out of the LogBox overlay
// (the console still prints it) until the sheet stops passing them.
LogBox.ignoreLogs(['[Reanimated] Dependencies should only be used on the web']);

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
    <Stack screenOptions={{ headerBackTitle: t('common.back') }}>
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
    const boot = async () => {
      let seedDemo: (() => void) | undefined;
      if (__DEV__ && typeof window !== 'undefined') {
        const mod = await import('../dev/demoSeed');
        seedDemo = mod.maybeSeedDemo;
      }
      await backends.hydrate();
      seedDemo?.();
      startSession();
    };
    void boot();
    void sidebar.hydrate();
    void sidebarTree.hydrate();
    void workbenchLayout.hydrate();
    void homeLayout.hydrate();
    void usageLog.hydrate();
    void preferences.hydrate();
  }, []);
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  if (!fontsLoaded || !hydrated) return null;

  return (
    <GestureHandlerRootView style={styles.root}>
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
        <GluestackUIProvider>
          <StatusBar style="auto" />
          <NavigationTheme>
            <SplitLayout>
              <Screens />
              <NotificationBridge />
            </SplitLayout>
          </NavigationTheme>
        </GluestackUIProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
