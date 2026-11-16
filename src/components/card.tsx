import type { Ref } from 'react';
import { View, type ViewInstance, type ViewProps } from 'react-native';

const SIZES = { default: 'gap-4 p-4', sm: 'gap-3 p-3' } as const;

/** A grouped block on beUI's surface: rounded, hairline border, the surface colour. */
export function Card({ size = 'default', className, ref, ...props }: ViewProps & { size?: keyof typeof SIZES; ref?: Ref<ViewInstance> }) {
  return <View {...props} ref={ref} className={`rounded-2xl border border-border bg-surface ${SIZES[size]} ${className ?? ''}`} />;
}
