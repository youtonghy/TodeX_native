'use client';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import React, { useEffect, useLayoutEffect } from 'react';
import { OverlayProvider } from '@gluestack-ui/core/overlay/creator';
import { ToastProvider } from '@gluestack-ui/core/toast/creator';
import { Uniwind } from 'uniwind';
import { script } from './script';

export type ModeType = 'light' | 'dark' | 'system';

const useSafeLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function GluestackUIProvider({
  mode = 'system',
  ...props
}: {
  mode?: ModeType;
  children?: React.ReactNode;
}) {
  const handleMediaQuery = React.useCallback(
    (e: MediaQueryListEvent) => {
      const resolvedMode = e.matches ? 'dark' : 'light';
      // Uniwind follows the system itself; the document class follows it here.
      script(resolvedMode);
    },
    []
  );

  useSafeLayoutEffect(() => {
    if (mode === 'system') return;
    script(mode);
    Uniwind.setTheme(mode);
  }, [mode]);

  useSafeLayoutEffect(() => {
    if (mode !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    // The system mode starts from the current appearance, then follows it.
    script('system');
    Uniwind.setTheme('system');
    media.addEventListener('change', handleMediaQuery);
    return () => media.removeEventListener('change', handleMediaQuery);
  }, [handleMediaQuery, mode]);

  return (
    <>
      <script
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: `(${script.toString()})('${mode}')`,
        }}
      />
      <OverlayProvider>
        <ToastProvider>
          <BottomSheetModalProvider>{props.children}</BottomSheetModalProvider>
        </ToastProvider>
      </OverlayProvider>
    </>
  );
}
