import { useState } from 'react';
import { useT } from '../../i18n';
import { Icon } from '../icon';
import { Button } from '../ui/button';
import { Input, InputField, InputSlot } from '../ui/input';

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
    <Input isDisabled={isDisabled}>
      <InputField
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
        className="font-mono"
      />
      <InputSlot>
        <Button
          size="icon"
          variant="ghost"
          accessibilityLabel={t(revealed ? 'cliSettings.hideValue' : 'cliSettings.showValue')}
          onPress={() => setRevealed((current) => !current)}
        >
          <Icon name={revealed ? 'eye-off-outline' : 'eye-outline'} size={18} className="text-foreground-icon-secondary" />
        </Button>
      </InputSlot>
    </Input>
  );
}
