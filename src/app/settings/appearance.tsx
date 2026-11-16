import { Stack } from 'expo-router';
import { useMemo } from 'react';
import { ScrollView } from 'react-native';
import { AppearancePicker, type AppearanceCopy } from '../../components/beui/premium/screens/appearance-picker';
import { useT } from '../../i18n';
import { preferences, useAppearancePreference } from '../../session/preferences';

/**
 * Settings → Appearance (the desktop's theme setting) on beUI Pro's
 * appearance picker: a live preview over light, dark or the system's mode,
 * applied at once and kept on this device. The template's accent and app
 * icon sections are left out.
 */
export default function AppearanceScreen() {
  const t = useT();
  const appearance = useAppearancePreference();
  const copy = useMemo<AppearanceCopy>(() => ({
    title: t('settings.theme'),
    subtitle: t('settings.themeHint'),
    themeLabel: t('settings.theme'),
    themes: { light: t('settings.themeLight'), dark: t('settings.themeDark'), system: t('settings.themeSystem') },
    accentLabel: '',
    accentName: () => '',
    iconLabel: '',
    preview: {
      greeting: t('sidebar.home'),
      name: 'TodeX',
      cardLabel: t('home.todayTokens'),
      cardValue: '128k',
      cardChange: '',
      button: t('sidebar.newConversation'),
      toggle: t('settings.notifyTaskDone'),
    },
  }), [t]);
  return (
    <>
      <Stack.Screen options={{ title: t('settings.appearance') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="p-4 pb-10">
        <AppearancePicker
          defaultTheme={appearance}
          onThemeChange={(next) => preferences.setAppearance(next)}
          accents={[]}
          icons={[]}
          avatar=""
          copy={copy}
        />
      </ScrollView>
    </>
  );
}
