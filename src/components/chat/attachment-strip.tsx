import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useT } from '../../i18n';
import type { ComposerAttachment } from '../../session/uploads';
import { Icon } from '../icon';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';

/** One attachment: a thumbnail or file name, its upload state, and a remove button. A failed one retries on tap. */
function AttachmentTile({ item, onRetry, onRemove }: { item: ComposerAttachment; onRetry: () => void; onRemove: () => void }) {
  const t = useT();
  const failed = item.state === 'failed';
  const label = failed
    ? t('chat.uploadFailedTap', { name: item.name })
    : item.state === 'uploading' ? t('chat.uploading', { name: item.name }) : item.name;
  return (
    <View className="relative pr-1.5 pt-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={failed ? item.error : undefined}
        disabled={!failed}
        onPress={onRetry}
        className={`h-14 flex-row items-center gap-2 overflow-hidden rounded-xl border bg-background-secondary-default ${failed ? 'border-border-error-default' : 'border-border-button-default'} ${item.previewUri ? 'w-14' : 'max-w-48 px-3'}`}
      >
        {item.previewUri ? (
          <Image source={{ uri: item.previewUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
        ) : (
          <>
            <Icon name="document-text-outline" size={20} className="text-foreground-icon-secondary" />
            <Text variant="body-2" numberOfLines={2} className="shrink">{item.name}</Text>
          </>
        )}
        {item.state !== 'uploaded' ? (
          <View className={`items-center justify-center bg-background-primary-default/70 ${item.previewUri ? 'absolute inset-0' : ''}`}>
            {failed ? <Icon name="refresh" size={18} className="text-text-error-primary" /> : <Spinner size="small" />}
          </View>
        ) : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('chat.removeAttachment', { name: item.name })}
        onPress={onRemove}
        hitSlop={6}
        className="absolute right-0 top-0 size-5 items-center justify-center rounded-full border border-border-button-default bg-background-tertiary-default active:opacity-70"
      >
        <Icon name="close" size={12} className="text-foreground-icon-primary" />
      </Pressable>
    </View>
  );
}

/** The composer's attachments above the input. */
export function AttachmentStrip({ items, onRetry, onRemove }: {
  items: readonly ComposerAttachment[];
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-2">
      {items.map((item) => (
        <AttachmentTile key={item.id} item={item} onRetry={() => onRetry(item.id)} onRemove={() => onRemove(item.id)} />
      ))}
    </ScrollView>
  );
}
