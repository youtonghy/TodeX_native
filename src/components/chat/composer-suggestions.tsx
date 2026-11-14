import { Fragment } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Divider } from '../ui/divider';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';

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
    <View className="max-h-56 overflow-hidden rounded-2xl border border-border-button-default bg-background-primary-default shadow-dropdown" accessibilityLabel={label}>
      {rows.length ? (
        <ScrollView keyboardShouldPersistTaps="always">
          {rows.map((row, index) => (
            <Fragment key={row.id}>
              {index ? <Divider className="ml-4 bg-separator-border" /> : null}
              <Pressable onPress={row.onPress} accessibilityRole="button" className="gap-0.5 px-4 py-2.5 active:bg-dropdown-item-hover-background web:hover:bg-dropdown-item-hover-background">
                <Text variant="body-2" weight="medium" numberOfLines={1}>{row.title}</Text>
                {row.description ? <Text variant="caption-1" tone="secondary" numberOfLines={1}>{row.description}</Text> : null}
              </Pressable>
            </Fragment>
          ))}
          {hint ? <Text variant="caption-1" tone="secondary" className="px-4 py-2">{hint}</Text> : null}
        </ScrollView>
      ) : (
        <View className="flex-row items-center gap-2 px-4 py-3">
          {loading ? <Spinner size="small" /> : null}
          <Text variant="body-2" tone="secondary">{empty}</Text>
        </View>
      )}
    </View>
  );
}
