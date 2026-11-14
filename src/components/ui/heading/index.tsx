import React from 'react';
import { Text } from 'react-native';
import { headingStyle, type HeadingStyleOptions } from './styles';

// One React Native Text across all platforms; role marks it as a heading
// while preserving native props such as numberOfLines.
type IHeadingProps = React.ComponentPropsWithoutRef<typeof Text> &
  Omit<HeadingStyleOptions, 'class'>;

const Heading = React.forwardRef<React.ComponentRef<typeof Text>, IHeadingProps>(
  function Heading(
    {
      className,
      size = 'lg',
      isTruncated,
      bold,
      underline,
      strikeThrough,
      sub,
      italic,
      highlight,
      ...props
    },
    ref
  ) {
    return (
      <Text
        ref={ref}
        role="heading"
        accessibilityRole="header"
        maxFontSizeMultiplier={2}
        {...props}
        className={headingStyle({
          size,
          isTruncated,
          bold,
          underline,
          strikeThrough,
          sub,
          italic,
          highlight,
          class: className,
        })}
      />
    );
  }
);

Heading.displayName = 'Heading';

export { Heading };
