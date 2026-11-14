import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from '../ui/text';

/** A BoardUI SettingsGroup on a settings page: heading, optional hint, then its rows (usually a `ListGroup`). */
export function SettingsSection({ title, hint, action, children }: {
  title?: string;
  hint?: ReactNode;
  /** Shown at the end of the heading row (a refresh button, a count). */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="gap-2">
      {title || action || typeof hint === 'string' ? (
        <View className="gap-0.5 px-3">
          {title || action ? (
            <View className="min-h-6 flex-row items-center gap-2">
              {title ? <Text variant="body-2" weight="medium" tone="secondary" className="flex-1">{title}</Text> : <View className="flex-1" />}
              {action}
            </View>
          ) : null}
          {typeof hint === 'string' ? <Text variant="body-2" tone="secondary">{hint}</Text> : null}
        </View>
      ) : null}
      {typeof hint !== 'string' ? hint : null}
      {children}
    </View>
  );
}
