import React, { createContext, useContext, useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { cx } from '../../../utils/cx';
import { useFormControlContext } from '../form-control';

type InputSize = 'sm' | 'md' | 'lg' | 'xl';

type InputContextValue = {
  size: InputSize;
  isDisabled: boolean;
  isInvalid: boolean;
  isReadOnly: boolean;
  isFocused: boolean;
  setFocused: (focused: boolean) => void;
};

const InputContext = createContext<InputContextValue>({
  size: 'md',
  isDisabled: false,
  isInvalid: false,
  isReadOnly: false,
  isFocused: false,
  setFocused: () => undefined,
});

const INPUT_SIZE: Record<InputSize, string> = {
  sm: 'min-h-8 px-2.5',
  md: 'min-h-9 px-3',
  lg: 'min-h-10 px-3.5',
  xl: 'min-h-11 px-4',
};

const INPUT_TEXT_SIZE: Record<InputSize, string> = {
  sm: 'text-caption-1-regular',
  md: 'text-body-regular',
  lg: 'text-body-regular',
  xl: 'text-headline-regular',
};

export type InputProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  size?: InputSize;
  variant?: 'outline' | 'underlined' | 'rounded';
  isDisabled?: boolean;
  isInvalid?: boolean;
  isReadOnly?: boolean;
};

const Input = React.forwardRef<React.ComponentRef<typeof View>, InputProps>(
  function Input(
    {
      className,
      size = 'md',
      variant = 'outline',
      isDisabled,
      isInvalid,
      isReadOnly,
      ...props
    },
    ref
  ) {
    const form = useFormControlContext();
    const [isFocused, setFocused] = useState(false);

    const disabled = isDisabled ?? form.isDisabled;
    const invalid = isInvalid ?? form.isInvalid;
    const readOnly = isReadOnly ?? form.isReadOnly;

    const ctxValue = useMemo<InputContextValue>(
      () => ({
        size,
        isDisabled: disabled,
        isInvalid: invalid,
        isReadOnly: readOnly,
        isFocused,
        setFocused,
      }),
      [size, disabled, invalid, readOnly, isFocused]
    );

    return (
      <InputContext.Provider value={ctxValue}>
        <View
          ref={ref}
          className={cx(
            'w-full flex-row items-center gap-2 overflow-hidden bg-background-primary-default shadow-2xs',
            variant === 'rounded'
              ? 'rounded-full border'
              : variant === 'underlined'
                ? 'rounded-none border-b bg-transparent shadow-none'
                : 'rounded-lg border',
            INPUT_SIZE[size],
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
      </InputContext.Provider>
    );
  }
);

export type InputIconProps = {
  as?: React.ComponentType<{ size?: number; className?: string }>;
  className?: string;
  size?: number;
  children?: React.ReactNode;
};

const InputIcon = React.forwardRef<React.ComponentRef<typeof View>, InputIconProps>(
  function InputIcon({ as: IconComponent, className, size = 16, children }, ref) {
    return (
      <View ref={ref} className={cx('items-center justify-center', className)}>
        {IconComponent ? (
          <IconComponent size={size} className="text-foreground-icon-secondary" />
        ) : (
          children
        )}
      </View>
    );
  }
);

export type InputSlotProps = Omit<React.ComponentPropsWithoutRef<typeof Pressable>, 'children'> & {
  className?: string;
  children?: React.ReactNode;
};

const InputSlot = React.forwardRef<React.ComponentRef<typeof Pressable>, InputSlotProps>(
  function InputSlot({ className, onPress, disabled, ...props }, ref) {
    const parent = useContext(InputContext);
    const off = Boolean(disabled ?? parent.isDisabled);
    if (!onPress) {
      return (
        <View className={cx('items-center justify-center', className)}>
          {props.children}
        </View>
      );
    }
    return (
      <Pressable
        ref={ref}
        onPress={onPress}
        disabled={off}
        className={cx('items-center justify-center', off && 'opacity-40', className)}
        {...props}
      />
    );
  }
);

export type InputFieldProps = React.ComponentPropsWithoutRef<typeof TextInput> & {
  className?: string;
  type?: 'text' | 'password';
};

const InputField = React.forwardRef<React.ComponentRef<typeof TextInput>, InputFieldProps>(
  function InputField(
    { className, accessibilityLabel, editable, secureTextEntry, type, onFocus, onBlur, ...props },
    ref
  ) {
    const parent = useContext(InputContext);
    const canEdit = editable ?? (!parent.isDisabled && !parent.isReadOnly);

    return (
      <TextInput
        ref={ref}
        aria-label={props['aria-label'] ?? accessibilityLabel ?? props.placeholder}
        placeholderTextColorClassName="accent-text-placeholder"
        maxFontSizeMultiplier={2}
        editable={canEdit}
        secureTextEntry={secureTextEntry ?? type === 'password'}
        onFocus={(event) => {
          parent.setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          parent.setFocused(false);
          onBlur?.(event);
        }}
        className={cx(
          'h-full flex-1 py-1 text-text-primary ios:leading-[0px] web:outline-none',
          INPUT_TEXT_SIZE[parent.size],
          parent.isDisabled && 'text-input-disabled-text',
          className
        )}
        {...props}
      />
    );
  }
);

Input.displayName = 'Input';
InputIcon.displayName = 'InputIcon';
InputSlot.displayName = 'InputSlot';
InputField.displayName = 'InputField';

export { Input, InputField, InputIcon, InputSlot };
