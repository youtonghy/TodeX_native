import { useT } from '../i18n';
import { cx } from '../utils/cx';
import { Icon } from './icon';
import { Input, InputField, InputSlot } from './ui/input';

/** A search field built on BoardUI's Input: magnifier, query input, and clear action while populated. */
export function SearchInput({ value, onChangeText, placeholder, className }: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const t = useT();
  return (
    <Input className={cx('min-h-10 rounded-2lg', className)}>
      <InputSlot>
        <Icon name="search" size={16} className="text-foreground-icon-secondary" />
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
          <Icon name="close-circle" size={16} className="text-foreground-icon-secondary" />
        </InputSlot>
      ) : null}
    </Input>
  );
}
