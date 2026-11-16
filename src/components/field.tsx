import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from './text';

/**
 * A labelled form field: label, the control (beUI's `Input`, a `TextArea`, a
 * `Switch`, …), a hint, and the error while there is one. Give the control
 * its own invalid state (`error` on `Input`, `invalid` on `TextArea`).
 */
export function Field({ label, hint, error, isRequired, isDisabled, className, children }: {
  label?: ReactNode;
  hint?: ReactNode;
  /** Shown while non-empty. */
  error?: string;
  isRequired?: boolean;
  isDisabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <View className={`gap-1.5 ${isDisabled ? 'opacity-60' : ''} ${className ?? ''}`}>
      {label ? (
        <Text size="sm" className="px-1 font-medium">
          {label}
          {isRequired ? <Text size="sm" className="text-destructive"> *</Text> : null}
        </Text>
      ) : null}
      {children}
      {hint ? <Text size="xs" className="px-1 text-muted">{hint}</Text> : null}
      {error ? <Text size="xs" accessibilityLiveRegion="polite" className="px-1 text-destructive">{error}</Text> : null}
    </View>
  );
}
