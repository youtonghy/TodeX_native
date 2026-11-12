import { AppState } from 'react-native';
import type { Timers } from './cliSettings';
import type { AppStateSource } from './links';
import { createStore, type Store } from './store';

/*
 * Polling of a background package operation (Pi `pi install|remove`, dsh
 * `plugin add|remove|…`, `omp plugin …`), as the desktop's plugin tabs do:
 * one read every `PLUGIN_POLL_MS` while it runs. The phone also stops while
 * the app is in the background and reads again as soon as it returns.
 */

export const PLUGIN_POLL_MS = 1500;

export type BackgroundOperation = { id: string; status: 'running' | 'succeeded' | 'failed'; error?: string };

const defaultTimers: Timers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type OperationPollerDeps<T extends BackgroundOperation> = {
  read: (id: string) => Promise<T>;
  /** Runs once when a read reports the operation ended. */
  onFinished: (operation: T) => void | Promise<void>;
  /** What a failed read turns the operation into (the desktop marks it failed with the read error). */
  onReadFailed: (operation: T, error: unknown) => T;
  timers?: Timers;
};

export class OperationPoller<T extends BackgroundOperation> {
  readonly state: Store<T | undefined> = createStore<T | undefined>(undefined);
  private timer: unknown = null;
  private active = true;
  private disposed = false;
  private stopAppState: (() => void) | null = null;
  private readonly timers: Timers;

  constructor(private readonly deps: OperationPollerDeps<T>) {
    this.timers = deps.timers ?? defaultTimers;
  }

  /** Follows the app's foreground state; returns a stop function. */
  attach(appState: AppStateSource = AppState): () => void {
    this.active = appState.currentState === 'active' || appState.currentState == null;
    const subscription = appState.addEventListener('change', (next) => {
      const active = next === 'active';
      if (active === this.active) return;
      this.active = active;
      if (active) this.schedule(0);
      else this.cancel();
    });
    this.stopAppState = () => subscription.remove();
    return () => this.detach();
  }

  running(): boolean {
    return this.state.get()?.status === 'running';
  }

  /** Shows `operation` and polls it while it runs. */
  track(operation: T): void {
    this.cancel();
    this.state.set(operation);
    this.schedule(PLUGIN_POLL_MS);
  }

  clear(): void {
    this.cancel();
    this.state.set(undefined);
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
    this.detach();
  }

  private detach(): void {
    this.stopAppState?.();
    this.stopAppState = null;
  }

  private cancel(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    if (this.disposed || !this.active || this.timer !== null || !this.running()) return;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.poll();
    }, ms);
  }

  private async poll(): Promise<void> {
    const operation = this.state.get();
    if (!operation || operation.status !== 'running') return;
    let next: T;
    try {
      next = await this.deps.read(operation.id);
    } catch (error) {
      if (this.disposed || this.state.get()?.id !== operation.id) return;
      this.state.set(this.deps.onReadFailed(operation, error));
      return;
    }
    if (this.disposed || this.state.get()?.id !== operation.id) return;
    this.state.set(next);
    if (next.status === 'running') {
      this.schedule(PLUGIN_POLL_MS);
      return;
    }
    await this.deps.onFinished(next);
  }
}
