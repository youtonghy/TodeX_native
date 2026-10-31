import { Button, Chip, TextArea } from 'heroui-native';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { Icon } from '../icon';

/** Message input: send, or stop while a turn runs (no queueing in this version). */
export function Composer({ value, onChange, onSend, onStop, running, sending, disabled, modelLabel, onPickModel }: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  running: boolean;
  sending: boolean;
  disabled: boolean;
  modelLabel: string;
  onPickModel?: () => void;
}) {
  const t = useT();
  return (
    <View className="gap-2 border-t border-border bg-background px-3 pb-3 pt-2">
      {onPickModel ? (
        <Chip size="sm" variant="secondary" className="self-start" onPress={onPickModel} accessibilityLabel={t('chat.selectModel')} disabled={running}>
          <Icon name="sparkles-outline" size={12} className="text-muted" />
          <Chip.Label>{modelLabel}</Chip.Label>
        </Chip>
      ) : null}
      <View className="flex-row items-end gap-2">
        <TextArea
          className="max-h-40 min-h-11 flex-1"
          value={value}
          onChangeText={onChange}
          placeholder={t('chat.placeholder')}
          editable={!disabled}
          numberOfLines={1}
        />
        {running ? (
          <Button isIconOnly variant="danger-soft" accessibilityLabel={t('chat.stop')} onPress={onStop}>
            <Icon name="stop" size={18} className="text-danger" />
          </Button>
        ) : (
          <Button isIconOnly accessibilityLabel={t('chat.send')} isDisabled={disabled || sending || !value.trim()} onPress={onSend}>
            <Icon name="arrow-up" size={20} className="text-accent-foreground" />
          </Button>
        )}
      </View>
    </View>
  );
}
