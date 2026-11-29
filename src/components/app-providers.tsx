import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { useEffect, type ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Uniwind } from 'uniwind';
import { useAppearancePreference } from '../session/preferences';
import { Toaster } from '@todex/beui/beui/components/toast';

/**
 * What the UI needs at the root: Uniwind in the light or dark mode picked in
 * Settings → Appearance (the system's by default), beUI's `Toaster` (the toasts `notify` shows) and the modal host the
 * bottom sheets (`components/bottom-sheet`) present into.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const appearance = useAppearancePreference();
  useEffect(() => {
    Uniwind.setTheme(appearance);
  }, [appearance]);
  return (
    <BottomSheetModalProvider>
      {children}
      <Toaster position="top" topInset={insets.top} bottomInset={insets.bottom} />
    </BottomSheetModalProvider>
  );
}
