import { View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { Spinner as Ring } from '@todex/beui/beui/components/button';

const SIZES = { small: 16, large: 28 } as const;

/**
 * beUI's turning ring for work in progress, in the muted colour unless
 * `colorClassName` names another (`text-on-primary`). `className` places it.
 */
export function Spinner({ size = 'small', className, colorClassName = 'text-muted', accessibilityLabel }: {
  size?: keyof typeof SIZES | number;
  className?: string;
  colorClassName?: string;
  accessibilityLabel?: string;
}) {
  const { color } = useResolveClassNames(colorClassName);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ busy: true }}
      className={`items-center justify-center ${className ?? ''}`}
    >
      <Ring size={typeof size === 'number' ? size : SIZES[size]} color={color} />
    </View>
  );
}
