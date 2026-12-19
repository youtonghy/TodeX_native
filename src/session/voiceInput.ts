import type { TranscriptionSettings } from '@todex/protocol/transcription';
import type { V2ApiClient } from '@todex/protocol/v2';
import { useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { t } from '../i18n';
import {
  startVoiceRecording,
  VoiceRecorderError,
  voiceRecorderSupported,
  type ActiveVoiceRecording,
} from '../platform/voiceRecorder';
import { createStore, useStore, type Store } from './store';

/**
 * Voice input (ported from the desktop's `session/voiceInput.ts`): records the
 * microphone, sends a 16 kHz mono 16-bit PCM WAV clip to `/v2/transcriptions`,
 * and delivers the transcript back to the target draft. API keys stay on the
 * backend; audio is never stored.
 */

export type VoicePhase = 'idle' | 'starting' | 'recording' | 'transcribing';

export type VoiceApi = Pick<V2ApiClient, 'getTranscriptionSettings' | 'transcribeAudio'>;

export type VoiceNotice = {
  status?: 'default' | 'success' | 'warning' | 'danger';
  title: string;
  description?: string;
  action?: { label: string; onPress: () => void };
};

export type VoiceState = {
  phase: VoicePhase;
  startedAt: number;
};

/** Whether each backend currently has a speech service selected (`provider !== null`). */
export const voiceServiceStore: Store<Record<string, boolean>> = createStore<Record<string, boolean>>({});

const VOICE_SERVICE_TTL_MS = 60_000;
const voiceServiceFetchedAt = new Map<string, number>();
const voiceServiceInflight = new Map<string, Promise<void>>();

/** Records the settings a backend just returned so open composers react immediately. */
export function noteVoiceService(backendId: string, { provider }: Pick<TranscriptionSettings, 'provider'>): void {
  voiceServiceFetchedAt.set(backendId, Date.now());
  const on = provider !== null;
  if (voiceServiceStore.get()[backendId] === on) return;
  voiceServiceStore.set((all) => ({ ...all, [backendId]: on }));
}

function readVoiceService(backendId: string, api: () => VoiceApi | null, force = false): void {
  const client = api();
  if (!client) return;
  if (voiceServiceInflight.has(backendId)) return;
  const last = voiceServiceFetchedAt.get(backendId) ?? 0;
  if (!force && last > 0 && Date.now() - last < VOICE_SERVICE_TTL_MS && backendId in voiceServiceStore.get()) return;
  const run = client.getTranscriptionSettings().then(
    (settings) => noteVoiceService(backendId, settings),
    (error: unknown) => console.warn('Could not read the voice input settings', error),
  ).finally(() => {
    if (voiceServiceInflight.get(backendId) === run) voiceServiceInflight.delete(backendId);
  });
  voiceServiceInflight.set(backendId, run);
}

/**
 * Whether `backendId` has a speech service picked; false until known.
 * Reads with a shared 60 s per-backend TTL and in-flight deduplication so
 * switching chats or mounting side chats does not re-seal `/v2/transcription/settings`.
 */
export function useVoiceServiceOn(
  backendId: string,
  available: boolean,
  api: () => VoiceApi | null,
): boolean {
  const apiRef = useRef(api);
  useEffect(() => { apiRef.current = api; }, [api]);
  useEffect(() => {
    if (!available || !backendId) return;
    readVoiceService(backendId, () => apiRef.current());
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') readVoiceService(backendId, () => apiRef.current());
    });
    return () => sub.remove();
  }, [available, backendId]);
  const on = useStore(voiceServiceStore, (all) => all[backendId] === true);
  return available && on;
}

/**
 * What goes between `before` and a transcript (the desktop's `transcriptSeparator`):
 * a space, except at the start, after whitespace, and after Chinese or Japanese text or punctuation.
 */
export function transcriptSeparator(before: string): '' | ' ' {
  return !before || /[\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]$/u.test(before) ? '' : ' ';
}

function recorderFailureMessage(error: unknown): string {
  if (error instanceof VoiceRecorderError) {
    if (error.kind === 'denied') return t('voice.micDenied');
    if (error.kind === 'missing') return t('voice.micMissing');
    if (error.kind === 'unreadable') return t('voice.recordingUnreadable');
  }
  return t('voice.micFailed');
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : undefined);

export type VoiceInputDeps = {
  backendId: string;
  api: () => VoiceApi | null;
  onTranscript: (target: string, text: string) => void;
  notify: (notice: VoiceNotice) => void;
  openSettings?: () => void;
  startRecording?: (maxDurationMs: number) => Promise<ActiveVoiceRecording>;
  now?: () => number;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
};

type ActiveRun = {
  target: string;
  client: VoiceApi;
  cancelled: boolean;
  ended: boolean;
  recording: ActiveVoiceRecording | null;
  limitTimer: ReturnType<typeof setTimeout> | null;
};

/**
 * Stateful controller for one microphone button.
 * Separating it from React makes lifecycle transitions (unmount discard,
 * target-switch transcribe, limit stop, retry) deterministic and unit-testable.
 */
export class VoiceInputController {
  readonly state: Store<VoiceState> = createStore<VoiceState>({ phase: 'idle', startedAt: 0 });
  private run: ActiveRun | null = null;
  private deps: VoiceInputDeps;
  private target: string;

  constructor(target: string, deps: VoiceInputDeps) {
    this.target = target;
    this.deps = deps;
  }

  update(target: string, deps: VoiceInputDeps): void {
    const previousTarget = this.target;
    this.target = target;
    this.deps = deps;
    // Switching conversations ends the active recording and transcribes it to its original target.
    if (previousTarget !== target && this.run && !this.run.ended) {
      void this.endRun(this.run, true);
    }
  }

  start(): void {
    if (this.run) return;
    const client = this.deps.api();
    if (!client) return;
    const run: ActiveRun = {
      target: this.target,
      client,
      cancelled: false,
      ended: false,
      recording: null,
      limitTimer: null,
    };
    this.run = run;
    this.state.set({ phase: 'starting', startedAt: 0 });

    void this.beginRun(run);
  }

  stop(): void {
    if (!this.run || this.run.ended) return;
    void this.endRun(this.run, true);
  }

  cancel(): void {
    if (!this.run || this.run.ended) return;
    void this.endRun(this.run, false);
  }

  /** Unmounting drops any running recording so the microphone is never left active without a control. */
  dispose(): void {
    if (!this.run) return;
    void this.endRun(this.run, false);
  }

  private clearTimer(run: ActiveRun): void {
    if (run.limitTimer !== null) {
      (this.deps.clearTimeoutFn ?? clearTimeout)(run.limitTimer);
      run.limitTimer = null;
    }
  }

  private finish(run: ActiveRun): void {
    run.ended = true;
    this.clearTimer(run);
    if (this.run === run) {
      this.run = null;
      this.state.set({ phase: 'idle', startedAt: 0 });
    }
  }

  private async beginRun(run: ActiveRun): Promise<void> {
    let maxDurationMs: number;
    try {
      const settings = await run.client.getTranscriptionSettings();
      noteVoiceService(this.deps.backendId, settings);
      if (this.run !== run || run.cancelled || run.ended) return;
      if (!settings.ready) {
        this.finish(run);
        this.deps.notify({
          status: 'default',
          title: t('voice.notSetUp'),
          description: t('voice.notSetUpHint'),
          ...(this.deps.openSettings ? { action: { label: t('voice.openSettings'), onPress: this.deps.openSettings } } : {}),
        });
        return;
      }
      maxDurationMs = settings.maxDurationMs;
    } catch (error) {
      if (this.run !== run || run.cancelled) return;
      this.finish(run);
      this.deps.notify({ status: 'danger', title: t('voice.failed'), description: messageOf(error) });
      return;
    }

    let recording: ActiveVoiceRecording;
    try {
      const starter = this.deps.startRecording ?? startVoiceRecording;
      recording = await starter(maxDurationMs);
    } catch (error) {
      if (this.run !== run || run.cancelled) return;
      this.finish(run);
      this.deps.notify({ status: 'danger', title: recorderFailureMessage(error), description: messageOf(error) });
      return;
    }

    if (this.run !== run || run.cancelled || run.ended) {
      recording.cancel();
      return;
    }

    run.recording = recording;
    this.state.set({ phase: 'recording', startedAt: (this.deps.now ?? Date.now)() });
    const setTimer = this.deps.setTimeoutFn ?? setTimeout;
    run.limitTimer = setTimer(() => {
      if (this.run !== run || run.ended) return;
      this.deps.notify({
        status: 'default',
        title: t('voice.limitReached', { seconds: Math.round(maxDurationMs / 1000) }),
      });
      void this.endRun(run, true);
    }, maxDurationMs);
  }

  private async endRun(run: ActiveRun, keep: boolean): Promise<void> {
    if (run.ended) return;
    run.ended = true;
    this.clearTimer(run);
    const recording = run.recording;
    run.recording = null;

    if (!keep || !recording) {
      run.cancelled = true;
      recording?.cancel();
      this.finish(run);
      return;
    }

    this.state.set((current) => ({ ...current, phase: 'transcribing' }));
    let wav: Uint8Array | null = null;
    try {
      wav = await recording.stop();
    } catch (error) {
      this.deps.notify({ status: 'danger', title: t('voice.recordingUnreadable'), description: messageOf(error) });
      this.finish(run);
      return;
    }
    if (!wav || !wav.byteLength) {
      this.finish(run);
      return;
    }
    try {
      await this.transcribe(run.client, run.target, wav);
    } finally {
      this.finish(run);
    }
  }

  private async transcribe(client: VoiceApi, to: string, wav: Uint8Array): Promise<void> {
    try {
      const { text } = await client.transcribeAudio(wav);
      if (text) this.deps.onTranscript(to, text);
      else this.deps.notify({ status: 'default', title: t('voice.noSpeech') });
    } catch (error) {
      // Keep the WAV clip for a one-tap retry so the user's speech is not lost.
      this.deps.notify({
        status: 'danger',
        title: t('voice.failed'),
        description: messageOf(error),
        action: { label: t('voice.retry'), onPress: () => { void this.transcribe(client, to, wav); } },
      });
    }
  }
}

export type VoiceInputHandle = {
  phase: VoicePhase;
  startedAt: number;
  start: () => void;
  stop: () => void;
  cancel: () => void;
};

/** React hook wrapper around {@link VoiceInputController}. */
export function useVoiceInput(options: {
  target: string;
  backendId: string;
  api: () => VoiceApi | null;
  onTranscript: (target: string, text: string) => void;
  notify: (notice: VoiceNotice) => void;
  openSettings?: () => void;
}): VoiceInputHandle {
  const controller = useMemo(
    () => new VoiceInputController(options.target, {
      backendId: options.backendId,
      api: options.api,
      onTranscript: options.onTranscript,
      notify: options.notify,
      openSettings: options.openSettings,
    }),
    // One controller per mount; `update()` tracks changing targets and callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  useEffect(() => {
    controller.update(options.target, {
      backendId: options.backendId,
      api: options.api,
      onTranscript: options.onTranscript,
      notify: options.notify,
      openSettings: options.openSettings,
    });
  }, [controller, options.target, options.backendId, options.api, options.onTranscript, options.notify, options.openSettings]);
  useEffect(() => () => controller.dispose(), [controller]);

  const { phase, startedAt } = useStore(controller.state);
  return {
    phase,
    startedAt,
    start: () => controller.start(),
    stop: () => controller.stop(),
    cancel: () => controller.cancel(),
  };
}

export { voiceRecorderSupported as voiceInputSupported };
