import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import React, { useEffect } from 'react';
import { View, type ViewProps } from 'react-native';
import { Uniwind } from 'uniwind';
import { ToastHostProvider } from '../toast';

export type ModeType = 'light' | 'dark' | 'system';

type ProviderProps = {
  mode?: ModeType;
  children?: React.ReactNode;
  style?: ViewProps['style'];
};

// Defaults to system appearance and hosts BoardUI toasts and bottom sheets.
export function BoardUIProvider({ mode = 'system', children, style }: ProviderProps) {
  useEffect(() => {
    Uniwind.setTheme(mode);
  }, [mode]);

  return (
    <View style={[{ flex: 1, height: '100%', width: '100%' }, style]}>
      <ToastHostProvider>
        <BottomSheetModalProvider>{children}</BottomSheetModalProvider>
      </ToastHostProvider>
    </View>
  );
}

export const GluestackUIProvider = BoardUIProvider;
