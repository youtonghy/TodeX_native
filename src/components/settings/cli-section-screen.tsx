import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useT } from '../../i18n';
import { Text } from '../ui/text';
import { BackendGate, usePanelBackend, type PanelBackend } from './backend-scope';

/**
 * The frame of one section of a CLI page: the title, the backend it acts on,
 * and the content once that backend can be reached. `scroll: false` leaves
 * scrolling to the content (lists).
 */
export function CliSectionScreen({ title, scroll = true, children }: {
  title: string;
  scroll?: boolean;
  children: (backend: PanelBackend) => ReactNode;
}) {
  const t = useT();
  const backend = usePanelBackend();
  const body = (
    <>
      {backend.profile ? <Text variant="body-2" className="text-text-secondary">{t('settingsPage.onBackend', { name: backend.profile.name })}</Text> : null}
      <BackendGate backend={backend}>{children(backend)}</BackendGate>
    </>
  );
  return (
    <>
      <Stack.Screen options={{ title }} />
      {scroll ? (
        <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
          {body}
        </ScrollView>
      ) : body}
    </>
  );
}
