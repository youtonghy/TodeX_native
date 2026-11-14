import React from 'react';
import { Text as RNText } from 'react-native';
import { textStyle, type TextStyleOptions } from './styles';

type ITextProps = React.ComponentProps<typeof RNText> & Omit<TextStyleOptions, 'class'>;

const Text = React.forwardRef<React.ComponentRef<typeof RNText>, ITextProps>(
  function Text(
    {
      className,
      variant,
      weight,
      tone,
      isTruncated,
      bold,
      underline,
      strikeThrough,
      size = 'md',
      sub,
      italic,
      highlight,
      ...props
    },
    ref
  ) {
    return (
      <RNText
        maxFontSizeMultiplier={2}
        className={textStyle({
          variant,
          weight,
          tone,
          isTruncated,
          bold,
          underline,
          strikeThrough,
          size,
          sub,
          italic,
          highlight,
          class: className,
        })}
        {...props}
        ref={ref}
      />
    );
  }
);

Text.displayName = 'Text';

export { Text };
