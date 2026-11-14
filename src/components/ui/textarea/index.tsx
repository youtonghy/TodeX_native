import React, { createContext, useContext, useMemo, useState } from 'react';
import { TextInput, View } from 'react-native';
import { cx } from '../../../utils/cx';
import { useFormControlContext } from '../form-control';

type TextareaSize = 'sm' | 'md' | 'lg' | 'xl';

type TextareaContextValue = {
  size: TextareaSize;
  isDisabled: boolean;
  isInvalid: boolean;
  isReadOnly: boolean;
  setFocused: (focused: boolean) => void;
};

const TextareaContext = createContext<TextareaContextValue>({
  size: 'md',
  isDisabled: false,
  isInvalid: false,
  isReadOnly: false,
  setFocused: () => undefined,
});

const TEXTAREA_INPUT_SIZE: Record<TextareaSize, string> = {
  sm: 'text-body-2-regular',
  md: 'text-body-regular',
  lg: 'text-headline-regular',
  xl: 'text-title-3-regular',
};

export type TextareaProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  variant?: 'default';
  size?: TextareaSize;
  isDisabled?: boolean;
  isInvalid?: boolean;
  isReadOnly?: boolean;
};

const Textarea = React.forwardRef<React.ComponentRef<typeof View>, TextareaProps>(
  function Textarea(
    { className, size = 'md', isDisabled, isInvalid, isReadOnly, ...props },
    ref
  ) {
    const form = useFormControlContext();
    const [isFocused, setFocused] = useState(false);

    const disabled = isDisabled ?? form.isDisabled;
    const invalid = isInvalid ?? form.isInvalid;
    const readOnly = isReadOnly ?? form.isReadOnly;

    const ctxValue = useMemo<TextareaContextValue>(
      () => ({
        size,
        isDisabled: disabled,
        isInvalid: invalid,
        isReadOnly: readOnly,
        setFocused,
      }),
      [size, disabled, invalid, readOnly]
    );

    return (
      <TextareaContext.Provider value={ctxValue}>
        <View
          ref={ref}
          className={cx(
            'h-[100px] w-full rounded-lg border bg-background-primary-default shadow-2xs',
            invalid
              ? 'border-border-error-default'
              : isFocused
                ? 'border-border-focus-ring'
                : 'border-border-button-default',
            disabled && 'bg-input-disabled-background opacity-50',
            className
          )}
          {...props}
        />
      </TextareaContext.Provider>
    );
  }
);

export type TextareaInputProps = React.ComponentPropsWithoutRef<typeof TextInput> & {
  className?: string;
};

const TextareaInput = React.forwardRef<
  React.ComponentRef<typeof TextInput>,
  TextareaInputProps
>(function TextareaInput({ className, accessibilityLabel, editable, onFocus, onBlur, ...props }, ref) {
  const parent = useContext(TextareaContext);
  const canEdit = editable ?? (!parent.isDisabled && !parent.isReadOnly);

  return (
    <TextInput
      ref={ref}
      multiline
      aria-label={props['aria-label'] ?? accessibilityLabel ?? props.placeholder}
      placeholderTextColorClassName="accent-text-placeholder"
      maxFontSizeMultiplier={2}
      textAlignVertical="top"
      editable={canEdit}
      onFocus={(event) => {
        parent.setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        parent.setFocused(false);
        onBlur?.(event);
      }}
      className={cx(
        'flex-1 p-2.5 text-text-primary web:outline-none',
        TEXTAREA_INPUT_SIZE[parent.size],
        parent.isDisabled && 'text-input-disabled-text',
        className
      )}
      {...props}
    />
  );
});

Textarea.displayName = 'Textarea';
TextareaInput.displayName = 'TextareaInput';

export { Textarea, TextareaInput };
