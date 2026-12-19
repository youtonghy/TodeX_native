import { VOICE_SAMPLE_RATE, type TranscriptionSettings } from '@todex/protocol/transcription';
import { setLocale } from '../i18n';
import { resampleChunksToMono16k, VoiceRecorderError, type ActiveVoiceRecording } from '../platform/voiceRecorder';
import {
  noteVoiceService,
  transcriptSeparator,
  VoiceInputController,
  voiceServiceStore,
  type VoiceApi,
  type VoiceNotice,
} from './voiceInput';

beforeAll(() => setLocale('en'));

const baseSettings = (overrides: Partial<TranscriptionSettings> = {}): TranscriptionSettings => ({
  provider: 'openai',
  language: '',
  openai: { apiKey: '__TODEX_MASKED__', baseUrl: '', model: '' },
  gemini: { apiKey: '', baseUrl: '', model: '' },
  deepseek: { apiKey: '', baseUrl: '', model: '' },
  ready: true,
  maxDurationMs: 60_000,
  ...overrides,
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test('transcriptSeparator adds a space only after non-CJK non-whitespace text', () => {
  expect(transcriptSeparator('')).toBe('');
  expect(transcriptSeparator('hello ')).toBe('');
  expect(transcriptSeparator('hello\n')).toBe('');
  expect(transcriptSeparator('你好')).toBe('');
  expect(transcriptSeparator('こんにちは')).toBe('');
  expect(transcriptSeparator('テスト')).toBe('');
  expect(transcriptSeparator('你好，')).toBe('');
  expect(transcriptSeparator('hello')).toBe(' ');
  expect(transcriptSeparator('foo.')).toBe(' ');
});

test('resampleChunksToMono16k downmixes stereo and resamples to 16 kHz within maxDurationMs', () => {
  // 48 kHz stereo for 100 ms => 4800 frames => 1600 mono 16 kHz samples.
  const frames = 4_800;
  const stereo = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i += 1) {
    stereo[i * 2] = 0.5;
    stereo[i * 2 + 1] = -0.5;
  }
  const resampled = resampleChunksToMono16k([{ samples: stereo, sampleRate: 48_000, channels: 2 }], 1_000);
  expect(resampled.length).toBe(1_600);
  expect(resampled[0]).toBeCloseTo(0, 5);

  const mono = new Float32Array(VOICE_SAMPLE_RATE); // 1 second at 16 kHz
  mono.fill(0.25);
  const capped = resampleChunksToMono16k([{ samples: mono, sampleRate: VOICE_SAMPLE_RATE, channels: 1 }], 250);
  expect(capped.length).toBe(VOICE_SAMPLE_RATE / 4);
  expect(capped[10]).toBeCloseTo(0.25, 5);
});

test('noteVoiceService updates the shared store per backend', () => {
  noteVoiceService('b-voice', baseSettings({ provider: 'openai' }));
  expect(voiceServiceStore.get()['b-voice']).toBe(true);
  noteVoiceService('b-voice', baseSettings({ provider: null, ready: false }));
  expect(voiceServiceStore.get()['b-voice']).toBe(false);
});

describe('VoiceInputController', () => {
  it('records, stops, transcribes and delivers text to the target', async () => {
    const delivered: [string, string][] = [];
    const notices: VoiceNotice[] = [];
    const wav = new Uint8Array([1, 2, 3, 4]);
    const recording: ActiveVoiceRecording = {
      stop: jest.fn(async () => wav),
      cancel: jest.fn(),
    };
    const api: VoiceApi = {
      getTranscriptionSettings: jest.fn(async () => baseSettings()),
      transcribeAudio: jest.fn(async () => ({ text: 'hello world', provider: 'openai' as const, durationMs: 1200 })),
    };
    const ctrl = new VoiceInputController('c1', {
      backendId: 'b1',
      api: () => api,
      onTranscript: (target, text) => delivered.push([target, text]),
      notify: (n) => notices.push(n),
      startRecording: async () => recording,
      now: () => 1234,
    });

    ctrl.start();
    await flush();
    expect(ctrl.state.get()).toEqual({ phase: 'recording', startedAt: 1234 });

    ctrl.stop();
    await flush();
    expect(api.transcribeAudio).toHaveBeenCalledWith(wav);
    expect(delivered).toEqual([['c1', 'hello world']]);
    expect(ctrl.state.get().phase).toBe('idle');
    expect(notices).toHaveLength(0);
  });

  it('notifies and offers settings when the backend service is not ready', async () => {
    const notices: VoiceNotice[] = [];
    const openSettings = jest.fn();
    const startRecording = jest.fn();
    const api: VoiceApi = {
      getTranscriptionSettings: jest.fn(async () => baseSettings({ ready: false })),
      transcribeAudio: jest.fn(),
    };
    const ctrl = new VoiceInputController('c1', {
      backendId: 'b1',
      api: () => api,
      onTranscript: jest.fn(),
      notify: (n) => notices.push(n),
      openSettings,
      startRecording,
    });

    ctrl.start();
    await flush();
    expect(startRecording).not.toHaveBeenCalled();
    expect(ctrl.state.get().phase).toBe('idle');
    expect(notices[0]?.action?.label).toBe('Open settings');
    notices[0]?.action?.onPress();
    expect(openSettings).toHaveBeenCalled();
  });

  it('discards the recording on dispose without transcribing', async () => {
    const cancel = jest.fn();
    const stop = jest.fn();
    const api: VoiceApi = {
      getTranscriptionSettings: jest.fn(async () => baseSettings()),
      transcribeAudio: jest.fn(),
    };
    const ctrl = new VoiceInputController('c1', {
      backendId: 'b1',
      api: () => api,
      onTranscript: jest.fn(),
      notify: jest.fn(),
      startRecording: async () => ({ stop, cancel }),
    });

    ctrl.start();
    await flush();
    ctrl.dispose();
    await flush();
    expect(cancel).toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(api.transcribeAudio).not.toHaveBeenCalled();
    expect(ctrl.state.get().phase).toBe('idle');
  });

  it('keeps the recording and delivers to the original target when switching targets', async () => {
    const delivered: [string, string][] = [];
    const wav = new Uint8Array([9, 8]);
    const api: VoiceApi = {
      getTranscriptionSettings: jest.fn(async () => baseSettings()),
      transcribeAudio: jest.fn(async () => ({ text: 'for c1', provider: 'openai' as const, durationMs: 500 })),
    };
    const deps = {
      backendId: 'b1',
      api: () => api,
      onTranscript: (target: string, text: string) => delivered.push([target, text]),
      notify: jest.fn(),
      startRecording: async () => ({ stop: async () => wav, cancel: jest.fn() }),
    };
    const ctrl = new VoiceInputController('c1', deps);
    ctrl.start();
    await flush();
    ctrl.update('c2', deps);
    await flush();
    expect(delivered).toEqual([['c1', 'for c1']]);
  });

  it('keeps the WAV clip for retry when transcription fails', async () => {
    const delivered: [string, string][] = [];
    const notices: VoiceNotice[] = [];
    const wav = new Uint8Array([7, 7]);
    let calls = 0;
    const api: VoiceApi = {
      getTranscriptionSettings: jest.fn(async () => baseSettings()),
      transcribeAudio: jest.fn(async () => {
        calls += 1;
        if (calls === 1) throw new Error('busy');
        return { text: 'second try', provider: 'openai' as const, durationMs: 400 };
      }),
    };
    const ctrl = new VoiceInputController('c1', {
      backendId: 'b1',
      api: () => api,
      onTranscript: (target, text) => delivered.push([target, text]),
      notify: (n) => notices.push(n),
      startRecording: async () => ({ stop: async () => wav, cancel: jest.fn() }),
    });

    ctrl.start();
    await flush();
    ctrl.stop();
    await flush();
    expect(notices[0]?.status).toBe('danger');
    expect(notices[0]?.action?.label).toBe('Try again');
    notices[0]?.action?.onPress();
    await flush();
    expect(delivered).toEqual([['c1', 'second try']]);
  });

  it('surfaces microphone permission denial clearly', async () => {
    const notices: VoiceNotice[] = [];
    const api: VoiceApi = {
      getTranscriptionSettings: jest.fn(async () => baseSettings()),
      transcribeAudio: jest.fn(),
    };
    const ctrl = new VoiceInputController('c1', {
      backendId: 'b1',
      api: () => api,
      onTranscript: jest.fn(),
      notify: (n) => notices.push(n),
      startRecording: async () => { throw new VoiceRecorderError('denied'); },
    });

    ctrl.start();
    await flush();
    expect(notices[0]?.status).toBe('danger');
    expect(notices[0]?.title).toContain('Microphone access was denied');
  });
});
