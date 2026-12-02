import { NativeModule, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

/** One app-level shortcut: ⌘ (iOS) or Ctrl (Android) with `input`, and Shift and Option / Alt as given. */
export type AppShortcut = { id: string; input: string; shift: boolean; alt: boolean; title: string };

declare class ComposerKeysNative extends NativeModule<{ onShortcut: (event: { id: string }) => void }> {
  /** Missing in builds made before app shortcuts were added. */
  setShortcuts?: (shortcuts: AppShortcut[]) => void;
}

/** Web handles keys in JS (`src/platform/hardwareShortcuts.web.ts`); a build without the module has no shortcuts. */
const native = Platform.OS === 'web' ? null : requireOptionalNativeModule<ComposerKeysNative>('ComposerKeys');

/**
 * App-level hardware keyboard shortcuts: `UIKeyCommand`s on the main window's
 * root view controller on iOS (listed in iPadOS's ⌘-hold overlay under their
 * titles), the activity window's key events on Android (listed in its Meta+/
 * helper). Only the shortcuts set are taken; other keys pass through.
 */
export const AppShortcuts = {
  available: typeof native?.setShortcuts === 'function',
  set(shortcuts: AppShortcut[]): void {
    native?.setShortcuts?.(shortcuts);
  },
  /** Calls `listener` with the id of each shortcut pressed; the returned function stops it. */
  addListener(listener: (id: string) => void): () => void {
    const subscription = native?.addListener('onShortcut', (event) => listener(event.id));
    return () => subscription?.remove();
  },
};
