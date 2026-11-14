import React from 'react';
import { View } from 'react-native';
import { cardStyle, type CardSize, type CardVariant } from './styles';

type ICardProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  size?: CardSize;
  variant?: CardVariant;
};

const Card = React.forwardRef<React.ComponentRef<typeof View>, ICardProps>(
  function Card({ className, size = 'default', variant = 'elevated', ...props }, ref) {
    return (
      <View
        className={cardStyle({ size, variant, class: className })}
        {...props}
        ref={ref}
      />
    );
  }
);

Card.displayName = 'Card';

export { Card };
