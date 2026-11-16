import { Fragment } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Divider, Text } from '../text';
import { Spinner } from '../spinner';

export type SuggestionRow = { id: string; title: string; description: string; onPress: () => void };

/**
 * The composer's `@` and `/` menu above the input (the desktop's suggestion
 * popover). Rows are tapped; with a hardware keyboard Return picks the first.
 */
export function ComposerSuggestions({ label, rows, empty, loading, hint }: {
  label: string;
  rows: readonly SuggestionRow[];
  /** Shown when there are no rows. */
  empty: string;
  loading: boolean;
  /** A note under the rows. */
  hint?: string;
}) {
  return (
    <View className="max-h-56 overflow-hidden rounded-xl border border-border bg-background" accessibilityLabel={label}>
      {rows.length ? (
        <ScrollView keyboardShouldPersistTaps="always">
          {rows.map((row, index) => (
            <Fragment key={row.id}>
              {index ? <Divider className="ml-4" /> : null}
              <Pressable onPress={row.onPress} accessibilityRole="button" className="gap-0.5 px-4 py-2 active:bg-surface web:hover:bg-surface">
                <Text size="sm" numberOfLines={1} className="font-medium">{row.title}</Text>
                {row.description ? <Text size="xs" numberOfLines={1} className="text-muted">{row.description}</Text> : null}
              </Pressable>
            </Fragment>
          ))}
          {hint ? <Text size="xs" className="px-4 py-2 text-muted">{hint}</Text> : null}
        </ScrollView>
      ) : (
        <View className="flex-row items-center gap-2 px-4 py-3">
          {loading ? <Spinner size="small" /> : null}
          <Text size="sm" className="text-muted">{empty}</Text>
        </View>
      )}
    </View>
  );
}
