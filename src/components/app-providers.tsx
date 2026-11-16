import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { useEffect, type ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Uniwind } from 'uniwind';
import { Toaster } from './beui/beui/components/toast';

/**
 * What the UI needs at the root: Uniwind following the system's light or dark
 * mode, beUI's `Toaster` (the toasts `notify` shows) and the modal host the
 * bottom sheets (`components/bottom-sheet`) present into.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  useEffect(() => {
    Uniwind.setTheme('system');
  }, []);
  return (
    <BottomSheetModalProvider>
      {children}
      <Toaster position="top" topInset={insets.top} bottomInset={insets.bottom} />
    </BottomSheetModalProvider>
  );
}
