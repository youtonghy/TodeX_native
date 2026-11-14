'use client';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import React, { useEffect, useLayoutEffect } from 'react';
import { Uniwind } from 'uniwind';
import { ToastHostProvider } from '../toast';
import { script } from './script';

export type ModeType = 'light' | 'dark' | 'system';

const useSafeLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

type ProviderProps = {
  mode?: ModeType;
  children?: React.ReactNode;
};

export function BoardUIProvider({ mode = 'system', children }: ProviderProps) {
  const handleMediaQuery = React.useCallback((e: MediaQueryListEvent) => {
    const resolvedMode = e.matches ? 'dark' : 'light';
    script(resolvedMode);
  }, []);

  useSafeLayoutEffect(() => {
    if (mode === 'system') return;
    script(mode);
    Uniwind.setTheme(mode);
  }, [mode]);

  useSafeLayoutEffect(() => {
    if (mode !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    script('system');
    Uniwind.setTheme('system');
    media.addEventListener('change', handleMediaQuery);
    return () => media.removeEventListener('change', handleMediaQuery);
  }, [handleMediaQuery, mode]);

  return (
    <ToastHostProvider>
      <BottomSheetModalProvider>{children}</BottomSheetModalProvider>
    </ToastHostProvider>
  );
}

export const GluestackUIProvider = BoardUIProvider;
