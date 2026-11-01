import { useT } from '../i18n';
import { Icon } from './icon';
import { Input, InputField, InputSlot } from './ui/input';

/** A search field on gluestack's Input: magnifier, the query, and a clear button while there is one. */
export function SearchInput({ value, onChangeText, placeholder, className }: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const t = useT();
  return (
    <Input className={`min-h-10 rounded-lg ${className ?? ''}`}>
      <InputSlot>
        <Icon name="search" size={16} className="text-muted-foreground" />
      </InputSlot>
      <InputField
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="never"
      />
      {value ? (
        <InputSlot onPress={() => onChangeText('')} accessibilityRole="button" accessibilityLabel={t('sidebar.clearSearch')} hitSlop={8}>
          <Icon name="close-circle" size={16} className="text-muted-foreground" />
        </InputSlot>
      ) : null}
    </Input>
  );
}
