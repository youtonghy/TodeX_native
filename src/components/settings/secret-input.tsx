import { useState } from 'react';
import { useT } from '../../i18n';
import { Pressable } from 'react-native';
import { Input } from '@todex/beui/beui/components/input';
import { Icon } from '../icon';

/**
 * A text input for a secret: masked until the eye button reveals it. The
 * revealed state lives only in this component, so leaving the screen hides
 * the value again.
 */
export function SecretInput({ value, onChangeText, label, placeholder, isDisabled }: {
  value: string;
  onChangeText: (value: string) => void;
  label: string;
  placeholder?: string;
  isDisabled?: boolean;
}) {
  const t = useT();
  const [revealed, setRevealed] = useState(false);
  return (
    <Input
      disabled={isDisabled}
      value={value}
      onChangeText={onChangeText}
      accessibilityLabel={label}
      placeholder={placeholder}
      secureTextEntry={!revealed}
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="off"
      textContentType="none"
      importantForAutofill="no"
      classNames={{ input: 'font-mono' }}
      rightIcon={(
        <Pressable accessibilityRole="button" accessibilityLabel={t(revealed ? 'cliSettings.hideValue' : 'cliSettings.showValue')} hitSlop={8} onPress={() => setRevealed((current) => !current)}>
          <Icon name={revealed ? 'eye-off-outline' : 'eye-outline'} size={18} className="text-muted" />
        </Pressable>
      )}
    />
  );
}
