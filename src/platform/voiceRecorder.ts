import { encodeVoiceWav, VOICE_SAMPLE_RATE } from '@todex/protocol/transcription';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export type VoiceRecorderErrorKind = 'denied' | 'missing' | 'failed' | 'unreadable';

export class VoiceRecorderError extends Error {
  constructor(readonly kind: VoiceRecorderErrorKind, message?: string) {
    super(message ?? kind);
  }
}

export type PcmChunk = {
  samples: Float32Array;
  sampleRate: number;
  channels: number;
};

/**
 * Downmixes interleaved PCM chunks to mono and linearly resamples to
 * {@link VOICE_SAMPLE_RATE} (16 kHz) when the hardware delivers a higher rate.
 */
export function resampleChunksToMono16k(chunks: readonly PcmChunk[], maxDurationMs: number): Float32Array {
  const maxOut = Math.max(0, Math.floor((maxDurationMs * VOICE_SAMPLE_RATE) / 1000));
  if (!chunks.length || maxOut === 0) return new Float32Array(0);
  const parts: Float32Array[] = [];
  let total = 0;
  for (const chunk of chunks) {
    const channels = Math.max(1, chunk.channels);
    const frames = Math.floor(chunk.samples.length / channels);
    if (frames <= 0) continue;
    const mono = new Float32Array(frames);
    if (channels === 1) {
      mono.set(chunk.samples.subarray(0, frames));
    } else {
      for (let i = 0; i < frames; i += 1) {
        let sum = 0;
        const offset = i * channels;
        for (let ch = 0; ch < channels; ch += 1) sum += chunk.samples[offset + ch];
        mono[i] = sum / channels;
      }
    }
    const rate = chunk.sampleRate > 0 ? chunk.sampleRate : VOICE_SAMPLE_RATE;
    let resampled: Float32Array;
    if (rate === VOICE_SAMPLE_RATE) {
      resampled = mono;
    } else {
      const ratio = rate / VOICE_SAMPLE_RATE;
      const outLen = Math.max(1, Math.floor(frames / ratio));
      resampled = new Float32Array(outLen);
      for (let i = 0; i < outLen; i += 1) {
        const pos = i * ratio;
        const left = Math.floor(pos);
        const right = Math.min(frames - 1, left + 1);
        const frac = pos - left;
        resampled[i] = mono[left] * (1 - frac) + mono[right] * frac;
      }
    }
    const remaining = maxOut - total;
    if (remaining <= 0) break;
    const slice = resampled.length > remaining ? resampled.subarray(0, remaining) : resampled;
    parts.push(slice);
    total += slice.length;
    if (total >= maxOut) break;
  }
  const merged = new Float32Array(total);
  let cursor = 0;
  for (const part of parts) {
    merged.set(part, cursor);
    cursor += part.length;
  }
  return merged;
}

export type ActiveVoiceRecording = {
  /** Stops recording and encodes a 16 kHz mono 16-bit PCM WAV clip (null when empty). */
  stop: () => Promise<Uint8Array | null>;
  /** Stops recording and discards captured audio. */
  cancel: () => void;
};

/** Whether this platform/build can capture microphone audio. */
export function voiceRecorderSupported(): boolean {
  if (Platform.OS === 'web') {
    return typeof MediaRecorder !== 'undefined' && typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function';
  }
  return requireOptionalNativeModule('ExpoAudio') != null;
}

async function startWebRecording(maxDurationMs: number): Promise<ActiveVoiceRecording> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    const message = error instanceof Error ? error.message : undefined;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new VoiceRecorderError('denied', message);
    if (name === 'NotFoundError') throw new VoiceRecorderError('missing', message);
    throw new VoiceRecorderError('failed', message);
  }
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size) chunks.push(event.data);
  };
  const release = () => {
    stream.getTracks().forEach((track) => track.stop());
  };
  let ended = false;
  recorder.start();

  return {
    cancel: () => {
      if (ended) return;
      ended = true;
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
    stop: async () => {
      if (ended) return null;
      ended = true;
      await new Promise<void>((resolve) => {
        if (recorder.state === 'inactive') {
          resolve();
          return;
        }
        recorder.onstop = () => resolve();
        recorder.stop();
      });
      release();
      if (!chunks.length) return null;
      try {
        const clip = new Blob(chunks, { type: recorder.mimeType });
        const audio = await new OfflineAudioContext(1, 1, VOICE_SAMPLE_RATE).decodeAudioData(await clip.arrayBuffer());
        const samples = new Float32Array(audio.length);
        for (let ch = 0; ch < audio.numberOfChannels; ch += 1) {
          const data = audio.getChannelData(ch);
          for (let i = 0; i < data.length; i += 1) samples[i] += data[i] / audio.numberOfChannels;
        }
        return encodeVoiceWav(samples, maxDurationMs);
      } catch (error) {
        throw new VoiceRecorderError('unreadable', error instanceof Error ? error.message : undefined);
      }
    },
  };
}

async function startNativeRecording(maxDurationMs: number): Promise<ActiveVoiceRecording> {
  const { AudioModule, requestRecordingPermissionsAsync, setAudioModeAsync } = await import('expo-audio');
  const permission = await requestRecordingPermissionsAsync();
  if (!permission.granted) throw new VoiceRecorderError('denied');
  await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
  const stream = new AudioModule.AudioStream({
    sampleRate: VOICE_SAMPLE_RATE,
    channels: 1,
    encoding: 'float32',
  });
  const chunks: PcmChunk[] = [];
  let approxMs = 0;
  const sub = stream.addListener('audioStreamBuffer', (buffer) => {
    if (approxMs > maxDurationMs + 1_000) return;
    // Copy the underlying buffer because native may reuse it between callbacks.
    const copied = new Float32Array(buffer.data.slice(0));
    const channels = Math.max(1, buffer.channels);
    const rate = buffer.sampleRate > 0 ? buffer.sampleRate : VOICE_SAMPLE_RATE;
    chunks.push({ samples: copied, sampleRate: rate, channels });
    approxMs += (copied.length / channels / rate) * 1000;
  });
  let ended = false;
  const cleanup = () => {
    sub.remove();
    try { stream.stop(); } catch { /* already stopped */ }
    try { stream.release(); } catch { /* already released */ }
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
  };
  try {
    await stream.start();
  } catch (error) {
    cleanup();
    throw new VoiceRecorderError('failed', error instanceof Error ? error.message : undefined);
  }
  return {
    cancel: () => {
      if (ended) return;
      ended = true;
      cleanup();
    },
    stop: async () => {
      if (ended) return null;
      ended = true;
      cleanup();
      if (!chunks.length) return null;
      try {
        const mono = resampleChunksToMono16k(chunks, maxDurationMs);
        if (!mono.length) return null;
        return encodeVoiceWav(mono, maxDurationMs);
      } catch (error) {
        throw new VoiceRecorderError('unreadable', error instanceof Error ? error.message : undefined);
      }
    },
  };
}

/** Starts capturing microphone audio and returns controls to stop (to WAV) or cancel. */
export async function startVoiceRecording(maxDurationMs: number): Promise<ActiveVoiceRecording> {
  if (Platform.OS === 'web') return startWebRecording(maxDurationMs);
  return startNativeRecording(maxDurationMs);
}
