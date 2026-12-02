import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useT } from '../../i18n';
import type { ComposerAttachment } from '../../session/uploads';
import { Icon } from '../icon';
import { Spinner } from '../spinner';
import { Text } from '../text';

/** One attachment: a thumbnail or file name, its upload state, and a remove button. A failed one retries on tap; any other opens its preview. */
function AttachmentTile({ item, onRetry, onRemove, onOpen }: { item: ComposerAttachment; onRetry: () => void; onRemove: () => void; onOpen: () => void }) {
  const t = useT();
  const failed = item.state === 'failed';
  const label = failed
    ? t('chat.uploadFailedTap', { name: item.name })
    : item.state === 'uploading' ? t('chat.uploading', { name: item.name }) : t('chat.openAttachment', { name: item.name });
  return (
    <View className="relative pr-1.5 pt-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={failed ? item.error : undefined}
        onPress={failed ? onRetry : onOpen}
        className={`h-14 flex-row items-center gap-2 overflow-hidden rounded-xl border bg-surface ${failed ? 'border-destructive' : 'border-border'} ${item.previewUri ? 'w-14' : 'max-w-48 px-3'}`}
      >
        {item.previewUri ? (
          <Image source={{ uri: item.previewUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
        ) : (
          <>
            <Icon name={item.kind === 'reference' ? 'quote-outline' : 'document-text-outline'} size={20} className="text-muted" />
            <Text size="sm" numberOfLines={2} className="shrink">{item.name}</Text>
          </>
        )}
        {item.state !== 'uploaded' ? (
          <View className={`items-center justify-center bg-background/60 ${item.previewUri ? 'absolute inset-0' : ''}`}>
            {failed ? <Icon name="refresh" size={18} className="text-destructive" /> : <Spinner size="small" />}
          </View>
        ) : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('chat.removeAttachment', { name: item.name })}
        onPress={onRemove}
        hitSlop={6}
        className="absolute right-0 top-0 size-5 items-center justify-center rounded-full border border-border bg-surface active:opacity-70"
      >
        <Icon name="close" size={12} className="text-foreground" />
      </Pressable>
    </View>
  );
}

/** The composer's attachments above the input. */
export function AttachmentStrip({ items, onRetry, onRemove, onOpen }: {
  items: readonly ComposerAttachment[];
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-2">
      {items.map((item) => (
        <AttachmentTile key={item.id} item={item} onRetry={() => onRetry(item.id)} onRemove={() => onRemove(item.id)} onOpen={() => onOpen(item.id)} />
      ))}
    </ScrollView>
  );
}
