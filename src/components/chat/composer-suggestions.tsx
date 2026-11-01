import { ListGroup, Separator, Spinner } from 'heroui-native';
import { Fragment } from 'react';
import { ScrollView, Text, View } from 'react-native';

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
    <ListGroup variant="secondary" className="max-h-56 overflow-hidden" accessibilityLabel={label}>
      {rows.length ? (
        <ScrollView keyboardShouldPersistTaps="always">
          {rows.map((row, index) => (
            <Fragment key={row.id}>
              {index ? <Separator className="mx-4" /> : null}
              <ListGroup.Item onPress={row.onPress} className="py-2">
                <ListGroup.ItemContent>
                  <ListGroup.ItemTitle numberOfLines={1}>{row.title}</ListGroup.ItemTitle>
                  {row.description ? <ListGroup.ItemDescription numberOfLines={1}>{row.description}</ListGroup.ItemDescription> : null}
                </ListGroup.ItemContent>
              </ListGroup.Item>
            </Fragment>
          ))}
          {hint ? <Text className="px-4 py-2 text-xs text-muted">{hint}</Text> : null}
        </ScrollView>
      ) : (
        <View className="flex-row items-center gap-2 px-4 py-3">
          {loading ? <Spinner size="sm" /> : null}
          <Text className="text-sm text-muted">{empty}</Text>
        </View>
      )}
    </ListGroup>
  );
}
