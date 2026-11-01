import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

type NativeProps = ViewProps & { onSubmit: () => void; children: ReactNode };

/** A build made before this module was added has no native view; it then wraps in a plain View (Return inserts a newline). */
const available = requireOptionalNativeModule('ComposerKeys') != null;
const NativeComposerKeys = available ? requireNativeView<NativeProps>('ComposerKeys') : null;

/** Hardware-keyboard Return asks to send (`onSubmit`); Shift+Return inserts a newline. */
export function ComposerKeys({ onSubmit, children, ...props }: NativeProps) {
  if (!NativeComposerKeys) return <View {...props}>{children}</View>;
  return <NativeComposerKeys {...props} onSubmit={onSubmit}>{children}</NativeComposerKeys>;
}
