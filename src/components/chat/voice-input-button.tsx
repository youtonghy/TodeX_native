import { Button } from '@todex/beui/beui/components/button';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import type { VoiceInputHandle } from '../../session/voiceInput';
import { Icon, iconSource } from '../icon';
import { Spinner } from '../spinner';
import { Text } from '../text';
import { useNow } from '../use-now';

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Microphone button for voice input (the desktop's `VoiceInputButton`):
 * - idle: icon button to start recording
 * - starting / transcribing: disabled spinner
 * - recording: discard button + elapsed time stop pill
 */
export function VoiceInputButton({ voice, disabled = false }: {
  voice: VoiceInputHandle;
  disabled?: boolean;
}) {
  const t = useT();
  const now = useNow(voice.phase === 'recording', 500);

  if (voice.phase === 'recording') {
    const elapsed = formatClock(voice.startedAt ? now - voice.startedAt : 0);
    return (
      <View className="flex-row items-center gap-1">
        <Button
          size="icon"
          variant="ghost"
          accessibilityLabel={t('voice.cancel')}
          icon={iconSource('close')}
          onPress={voice.cancel}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('voice.stop')}
          onPress={voice.stop}
          className="h-8 flex-row items-center gap-1.5 rounded-full bg-destructive px-2.5 active:opacity-80"
        >
          <View className="size-2 rounded-full bg-on-primary" />
          <Text size="xs" className="font-medium text-on-primary" style={{ fontVariant: ['tabular-nums'] }}>
            {elapsed}
          </Text>
          <Icon name="stop-circle-outline" size={14} className="text-on-primary" />
        </Pressable>
      </View>
    );
  }

  if (voice.phase === 'starting' || voice.phase === 'transcribing') {
    return (
      <View
        accessible
        accessibilityLabel={t('voice.transcribing')}
        className="size-8 items-center justify-center"
      >
        <Spinner size="small" />
      </View>
    );
  }

  return (
    <Button
      size="icon"
      variant="ghost"
      disabled={disabled}
      accessibilityLabel={t('voice.start')}
      icon={iconSource('mic-outline')}
      onPress={voice.start}
    />
  );
}
