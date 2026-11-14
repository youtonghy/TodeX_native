import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from '../ui/text';

/** A titled group on a settings page: heading, optional hint, then its rows (usually a `ListGroup`). */
export function SettingsSection({ title, hint, action, children }: {
  title?: string;
  hint?: ReactNode;
  /** Shown at the end of the heading row (a refresh button, a count). */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="gap-2">
      {title || action ? (
        <View className="min-h-6 flex-row items-center gap-2 px-1">
          {title ? <Text size="sm" className="flex-1 font-medium text-muted-foreground">{title}</Text> : <View className="flex-1" />}
          {action}
        </View>
      ) : null}
      {typeof hint === 'string' ? <Text size="sm" className="px-1 text-muted-foreground">{hint}</Text> : hint}
      {children}
    </View>
  );
}
