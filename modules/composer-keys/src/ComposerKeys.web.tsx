import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

/** On web the composer handles Return in the text input's `onKeyPress`, which sees `shiftKey`. */
export function ComposerKeys({ onSubmit: _onSubmit, children, ...props }: ViewProps & { onSubmit: () => void; children: ReactNode }) {
  return <View {...props}>{children}</View>;
}
