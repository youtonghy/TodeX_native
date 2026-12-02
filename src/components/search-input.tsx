import type { Ref } from 'react';
import { Pressable, type TextInputInstance } from 'react-native';
import { useT } from '../i18n';
import { Input } from '@todex/beui/beui/components/input';
import { Icon, iconSource } from './icon';

/** A search field on beUI's Input: magnifier, the query, and a clear button while there is one. */
export function SearchInput({ value, onChangeText, placeholder, className, inputRef }: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  className?: string;
  /** The text field, to focus it from a keyboard shortcut. */
  inputRef?: Ref<TextInputInstance>;
}) {
  const t = useT();
  return (
    <Input
      ref={inputRef}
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
