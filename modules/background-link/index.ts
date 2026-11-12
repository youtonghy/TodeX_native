import { NativeModule, requireOptionalNativeModule, type EventSubscription } from 'expo';

declare class BackgroundLinkNative extends NativeModule<{ onStop: () => void }> {
  isSupported(): boolean;
  isRunning(): boolean;
  start(title: string, text: string, stopLabel: string): boolean;
  stop(): void;
}

/** A build made before this module was added (and web) has none: alerts then arrive only while the app runs. */
const native = requireOptionalNativeModule<BackgroundLinkNative>('BackgroundLink');

/**
 * Android's background link: a foreground service that keeps the app
 * process, and so its backend links, running in the background. iOS has no
 * such service (its stub reports unsupported).
 */
export const BackgroundLink = {
  /** The service exists in this build and on this platform. */
  isSupported: (): boolean => native?.isSupported() ?? false,
  isRunning: (): boolean => native?.isRunning() ?? false,
  /** Starts it with its ongoing notification's texts; false when the system refused. */
  start: (title: string, text: string, stopLabel: string): boolean => native?.start(title, text, stopLabel) ?? false,
  stop: (): void => native?.stop(),
  /** The user stopped it from its notification. */
  addStopListener: (listener: () => void): EventSubscription | null => native?.addListener('onStop', listener) ?? null,
};
