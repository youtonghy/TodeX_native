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
import { HeroUINativeProvider, useThemeColor } from 'heroui-native';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { useEffect, useMemo, type ReactNode } from 'react';
import { useUniwind } from 'uniwind';
import '../../global.css';
import { useT } from '../i18n';
import { backends } from '../session/backends';
import { startSession } from '../session';
import { useBackends } from '../session/useBackends';

/** Native headers and screen backgrounds in the HeroUI theme's colours, light or dark. */
function NavigationTheme({ children }: { children: ReactNode }) {
  const { theme } = useUniwind();
  const [background, foreground, separator, accent] = useThemeColor(['background', 'foreground', 'separator', 'accent']);
  const value = useMemo<Theme>(() => {
    const base = theme === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, background, card: background, text: foreground, border: separator, primary: accent } };
  }, [theme, background, foreground, separator, accent]);
  return <ThemeProvider value={value}>{children}</ThemeProvider>;
}

export default function RootLayout() {
  const t = useT();
  const { hydrated } = useBackends();
  useEffect(() => {
    void backends.hydrate().then(startSession);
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
        <HeroUINativeProvider config={{ textProps: { maxFontSizeMultiplier: 2 } }}>
          <StatusBar style="auto" />
          <NavigationTheme>
            <Stack screenOptions={{ headerBackTitle: t('common.back') }}>
              <Stack.Screen name="welcome" options={{ headerShown: false }} />
              <Stack.Screen name="backends/scan" options={{ presentation: 'modal', title: t('scan.title') }} />
            </Stack>
          </NavigationTheme>
        </HeroUINativeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
