import type { VariantProps } from '@gluestack-ui/utils/nativewind-utils';
import React from 'react';
import { Text } from 'react-native';
import { headingStyle } from './styles';

// TodeX: one React Native Text on every platform (the generated version mapped
// sizes to @expo/html-elements H1–H6 and raw DOM headings on web, which drop
// React Native props such as numberOfLines); the role marks it as a heading.
type IHeadingProps = React.ComponentPropsWithoutRef<typeof Text> & VariantProps<typeof headingStyle>;

const Heading = React.forwardRef<React.ComponentRef<typeof Text>, IHeadingProps>(function Heading(
  { className, size = 'lg', isTruncated, bold, underline, strikeThrough, sub, italic, highlight, ...props },
  ref,
) {
  return (
    <Text
      ref={ref}
      role="heading"
      accessibilityRole="header"
      maxFontSizeMultiplier={2}
      {...props}
      className={headingStyle({ size, isTruncated, bold, underline, strikeThrough, sub, italic, highlight, class: className })}
    />
  );
});

Heading.displayName = 'Heading';

export { Heading };
