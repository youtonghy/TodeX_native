import React, { createContext, useContext, useMemo } from 'react';
import { Text, View } from 'react-native';
import { cx } from '../../../utils/cx';

export type FormControlContextValue = {
  isInvalid: boolean;
  isRequired: boolean;
  isDisabled: boolean;
  isReadOnly: boolean;
  size: 'sm' | 'md' | 'lg';
};

const FormControlContext = createContext<FormControlContextValue>({
  isInvalid: false,
  isRequired: false,
  isDisabled: false,
  isReadOnly: false,
  size: 'md',
});

export function useFormControlContext(): FormControlContextValue {
  return useContext(FormControlContext);
}

type TextModifierProps = {
  isTruncated?: boolean;
  bold?: boolean;
  underline?: boolean;
  strikeThrough?: boolean;
  sub?: boolean;
  italic?: boolean;
  highlight?: boolean;
};

function textModifiers({
  isTruncated,
  bold,
  underline,
  strikeThrough,
  sub,
  italic,
  highlight,
}: TextModifierProps): string {
  return cx(
    isTruncated && 'web:truncate',
    bold && 'font-bold',
    underline && 'underline',
    strikeThrough && 'line-through',
    sub && 'text-caption-1-regular',
    italic && 'italic',
    highlight && 'bg-yellow-500'
  );
}

export type FormControlProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  isInvalid?: boolean;
  isRequired?: boolean;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  size?: 'sm' | 'md' | 'lg';
};

const FormControl = React.forwardRef<React.ComponentRef<typeof View>, FormControlProps>(
  function FormControl(
    {
      className,
      isInvalid = false,
      isRequired = false,
      isDisabled = false,
      isReadOnly = false,
      size = 'md',
      ...props
    },
    ref
  ) {
    const ctxValue = useMemo<FormControlContextValue>(
      () => ({ isInvalid, isRequired, isDisabled, isReadOnly, size }),
      [isInvalid, isRequired, isDisabled, isReadOnly, size]
    );

    return (
      <FormControlContext.Provider value={ctxValue}>
        <View
          ref={ref}
          className={cx('flex flex-col', className)}
          {...props}
        />
      </FormControlContext.Provider>
    );
  }
);

const FormControlLabel = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string; htmlFor?: string }
>(function FormControlLabel({ className, children, ...props }, ref) {
  const { isRequired } = useContext(FormControlContext);
  return (
    <View
      ref={ref}
      className={cx('mb-1.5 flex-row items-center justify-start gap-0.5', className)}
      {...props}
    >
      {children}
      {isRequired ? <FormControlLabelAstrick>*</FormControlLabelAstrick> : null}
    </View>
  );
});

const FormControlLabelText = React.forwardRef<
  React.ComponentRef<typeof Text>,
  React.ComponentPropsWithoutRef<typeof Text> & TextModifierProps & { className?: string }
>(function FormControlLabelText(
  { className, isTruncated, bold, underline, strikeThrough, sub, italic, highlight, ...props },
  ref
) {
  return (
    <Text
      ref={ref}
      maxFontSizeMultiplier={2}
      className={cx(
        'text-body-2-medium text-text-primary',
        textModifiers({ isTruncated, bold, underline, strikeThrough, sub, italic, highlight }),
        className
      )}
      {...props}
    />
  );
});

const FormControlLabelAstrick = React.forwardRef<
  React.ComponentRef<typeof Text>,
  React.ComponentPropsWithoutRef<typeof Text> & TextModifierProps & { className?: string }
>(function FormControlLabelAstrick(
  { className, isTruncated, bold, underline, strikeThrough, sub, italic, highlight, ...props },
  ref
) {
  return (
    <Text
      ref={ref}
      maxFontSizeMultiplier={2}
      className={cx(
        'text-body-2-medium text-text-error-primary',
        textModifiers({ isTruncated, bold, underline, strikeThrough, sub, italic, highlight }),
        className
      )}
      {...props}
    />
  );
});

const FormControlHelper = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function FormControlHelper({ className, ...props }, ref) {
  return (
    <View
      ref={ref}
      className={cx('mt-1 flex-row items-center justify-start', className)}
      {...props}
    />
  );
});

const FormControlHelperText = React.forwardRef<
  React.ComponentRef<typeof Text>,
  React.ComponentPropsWithoutRef<typeof Text> & TextModifierProps & { className?: string }
>(function FormControlHelperText(
  { className, isTruncated, bold, underline, strikeThrough, sub, italic, highlight, ...props },
  ref
) {
  return (
    <Text
      ref={ref}
      maxFontSizeMultiplier={2}
      className={cx(
        'text-caption-1-regular text-text-secondary',
        textModifiers({ isTruncated, bold, underline, strikeThrough, sub, italic, highlight }),
        className
      )}
      {...props}
    />
  );
});

const FormControlError = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function FormControlError({ className, children, ...props }, ref) {
  const { isInvalid } = useContext(FormControlContext);
  if (!isInvalid) return null;
  return (
    <View
      ref={ref}
      className={cx('mt-1 flex-row items-center justify-start gap-1', className)}
      {...props}
    >
      {children}
    </View>
  );
});

const FormControlErrorText = React.forwardRef<
  React.ComponentRef<typeof Text>,
  React.ComponentPropsWithoutRef<typeof Text> & TextModifierProps & { className?: string }
>(function FormControlErrorText(
  { className, isTruncated, bold, underline, strikeThrough, sub, italic, highlight, ...props },
  ref
) {
  return (
    <Text
      ref={ref}
      maxFontSizeMultiplier={2}
      className={cx(
        'text-caption-1-regular text-text-error-primary',
        textModifiers({ isTruncated, bold, underline, strikeThrough, sub, italic, highlight }),
        className
      )}
      {...props}
    />
  );
});

const FormControlErrorIcon = React.forwardRef<
  React.ComponentRef<typeof View>,
  {
    as?: React.ComponentType<{ size?: number; className?: string }>;
    className?: string;
    size?: number;
    children?: React.ReactNode;
  }
>(function FormControlErrorIcon({ as: IconComponent, className, size = 16, children }, ref) {
  return (
    <View ref={ref} className={cx('items-center justify-center', className)}>
      {IconComponent ? (
        <IconComponent size={size} className="text-foreground-icon-error" />
      ) : (
        children
      )}
    </View>
  );
});

FormControl.displayName = 'FormControl';
FormControlError.displayName = 'FormControlError';
FormControlErrorText.displayName = 'FormControlErrorText';
FormControlErrorIcon.displayName = 'FormControlErrorIcon';
FormControlLabel.displayName = 'FormControlLabel';
FormControlLabelText.displayName = 'FormControlLabelText';
FormControlLabelAstrick.displayName = 'FormControlLabelAstrick';
FormControlHelper.displayName = 'FormControlHelper';
FormControlHelperText.displayName = 'FormControlHelperText';

export {
  FormControl,
  FormControlError,
  FormControlErrorIcon,
  FormControlErrorText,
  FormControlHelper,
  FormControlHelperText,
  FormControlLabel,
  FormControlLabelAstrick,
  FormControlLabelText,
};
