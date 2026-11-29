import { Pressable } from 'react-native';
import { useT } from '../i18n';
import { Input } from '@todex/beui/beui/components/input';
import { Icon, iconSource } from './icon';

/** A search field on beUI's Input: magnifier, the query, and a clear button while there is one. */
export function SearchInput({ value, onChangeText, placeholder, className }: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const t = useT();
  return (
    <Input
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      accessibilityLabel={placeholder}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="search"
      clearButtonMode="never"
      leftIcon={iconSource('search')}
      rightIcon={value ? (
        <Pressable onPress={() => onChangeText('')} accessibilityRole="button" accessibilityLabel={t('sidebar.clearSearch')} hitSlop={8}>
          <Icon name="close-circle" size={16} className="text-muted" />
        </Pressable>
      ) : undefined}
      className={className}
    />
  );
}
