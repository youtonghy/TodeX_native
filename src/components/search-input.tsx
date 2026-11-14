import { useT } from '../i18n';
import { cx } from '../utils/cx';
import { Icon } from './icon';
import { Input, InputField, InputSlot } from './ui/input';

/** A BoardUI quick-search field: magnifier, query input, and clear action while populated. */
export function SearchInput({ value, onChangeText, placeholder, className }: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const t = useT();
  return (
    <Input size="sm" className={cx('h-9 min-h-9 rounded-2lg border-0 bg-background-tertiary-default px-2.5 shadow-none', className)}>
      <InputSlot>
        <Icon name="search" size={16} className="text-foreground-icon-tertiary" />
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
        className="text-body-2-regular"
      />
      {value ? (
        <InputSlot onPress={() => onChangeText('')} accessibilityRole="button" accessibilityLabel={t('sidebar.clearSearch')} hitSlop={8}>
          <Icon name="close-circle" size={16} className="text-foreground-icon-secondary" />
        </InputSlot>
      ) : null}
    </Input>
  );
}
