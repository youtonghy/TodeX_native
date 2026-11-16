import { useState, type Ref } from 'react';
import { Platform, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

/**
 * A multi-line field in beUI's input style (beUI's `Input` is single-line):
 * a rounded border that darkens while focused and turns destructive when
 * invalid. `className` sizes the frame (`h-48`, `min-h-24`), `inputClassName`
 * styles the text (`font-mono text-xs`).
 */
export function TextArea({ invalid = false, disabled = false, readOnly = false, className, inputClassName, onFocus, onBlur, ref, ...props }: Omit<TextInputProps, 'editable' | 'multiline'> & {
  invalid?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
  inputClassName?: string;
  ref?: Ref<TextInputInstance>;
}) {
  const { theme } = useUniwind();
  const [focused, setFocused] = useState(false);
  const { color: foreground } = useResolveClassNames('text-foreground');
  const { color: placeholder } = useResolveClassNames('text-muted/60');
  const frame = invalid ? 'border-destructive' : focused ? 'border-foreground/40' : 'border-border-strong';
  return (
    <View className={`min-h-24 overflow-hidden rounded-2xl border ${frame} ${disabled ? 'opacity-60' : ''} ${className ?? ''}`}>
      <TextInput
        {...props}
        ref={ref}
        multiline
        editable={!disabled && !readOnly}
        aria-invalid={invalid}
        textAlignVertical="top"
        placeholderTextColor={placeholder}
        cursorColor={foreground}
        selectionColor={foreground}
        keyboardAppearance={theme}
        className={`flex-1 px-3.5 py-3 text-base text-foreground ${inputClassName ?? ''}`}
        style={styles.input}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Web textareas draw their own focus outline; the frame's border replaces it.
  input: Platform.select({ web: { outlineStyle: 'none' as 'solid' }, default: {} }),
});
