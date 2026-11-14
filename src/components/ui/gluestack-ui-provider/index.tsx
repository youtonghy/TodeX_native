import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { OverlayProvider } from '@gluestack-ui/core/overlay/creator';
import { ToastProvider } from '@gluestack-ui/core/toast/creator';
import React, { useEffect } from 'react';
import { View, type ViewProps } from 'react-native';
import { Uniwind } from 'uniwind';

export type ModeType = 'light' | 'dark' | 'system';

// TodeX: defaults to the system appearance, and provides the modal host the
// app's bottom sheets (`components/ui/bottomsheet`) present into.
export function GluestackUIProvider({
  mode = 'system',
  ...props
}: {
  mode?: ModeType;
  children?: React.ReactNode;
  style?: ViewProps['style'];
}) {
  useEffect(() => {
    Uniwind.setTheme(mode);
  }, [mode]);

  return (
    <View style={[{ flex: 1, height: '100%', width: '100%' }, props.style]}>
      <OverlayProvider>
        <ToastProvider>
          <BottomSheetModalProvider>{props.children}</BottomSheetModalProvider>
        </ToastProvider>
      </OverlayProvider>
    </View>
  );
}
