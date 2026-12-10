import { BottomSheetTextInput as GorhomTextInput } from '@gorhom/bottom-sheet';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { useResolveClassNames, useUniwind, withUniwind } from 'uniwind';
import { Button } from '@todex/beui/beui/components/button';
import { useT } from '../../i18n';
import { BottomSheet, BottomSheetTitle } from '../bottom-sheet';
import { formatBytes } from '../format';
import { Spinner } from '../spinner';
import { Text } from '../text';

const StyledTextInput = withUniwind(GorhomTextInput);

/** What a preview shows: an image, text (known or read on open), or neither. */
export type PreviewContent = { text?: string | null; imageUri?: string };

export type PreviewAttachment = {
  /** Tells one attachment from the next while the sheet stays mounted. */
  id: string;
  name: string;
  kind: 'image' | 'file' | 'reference';
  mimeType: string;
  sizeBytes: number | null;
  /** Where the backend stored the upload; the agent receives this path. */
  location?: string;
  /** Content known up front. */
  content?: PreviewContent;
  /** Content read when the preview opens (a file's text from its source or the backend). */
  load?: () => Promise<PreviewContent | null>;
};

/** What `load` returned, for the attachment it was read for. */
type Loaded = { attachment: PreviewAttachment; content: PreviewContent | null };

/**
 * An attachment's preview (the desktop's `ComposerAttachmentPreview` and
 * `SentAttachmentPreview`, as a sheet): the image full-size, the text, or
 * "nothing to preview". With `onSaveText` a non-image attachment's text is
 * editable and saved; `onJump` adds the desktop's "Jump to message" for a
 * quote. Read-only, the text is selectable.
 */
export function AttachmentPreviewSheet({ attachment, onClose, onSaveText, onExpandText, onJump }: {
  attachment: PreviewAttachment | null;
  onClose: () => void;
  onSaveText?: (text: string) => void;
  onExpandText?: (text: string) => void;
  onJump?: () => void;
}) {
  const t = useT();
  const { height } = useWindowDimensions();
  const { theme } = useUniwind();
  const { color: placeholder } = useResolveClassNames('text-muted/60');
  // Kept through the closing animation, which still shows its content.
  const [shown, setShown] = useState(attachment);
  if (attachment && attachment !== shown) setShown(attachment);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    const load = attachment?.load;
    if (!attachment || !load) return;
    let current = true;
    load().then(
      (content) => { if (current) setLoaded({ attachment, content }); },
      () => { if (current) setLoaded({ attachment, content: null }); },
    );
    return () => { current = false; };
  }, [attachment]);

  if (!shown) return null;
  const loading = shown.load !== undefined && loaded?.attachment !== shown;
  const content = shown.load ? (loaded?.attachment === shown ? loaded.content : null) : shown.content ?? null;
  const text = content?.text ?? null;
  const editable = Boolean(onSaveText) && shown.kind !== 'image' && text !== null;
  const draftText = draft?.id === shown.id ? draft.text : text ?? '';
  const kindLabel = shown.kind === 'image' ? t('session.kindImage') : shown.kind === 'reference' ? t('session.kindReference') : t('session.kindFile');
  const meta = [kindLabel, shown.mimeType, shown.sizeBytes ? formatBytes(shown.sizeBytes) : ''].filter(Boolean).join(' · ');
  const bodyHeight = height * 0.55;

  return (
    <BottomSheet
      isOpen={attachment !== null}
      onOpenChange={(open) => {
        if (open) return;
        setDraft(null);
        onClose();
      }}
      // The body scrolls on its own; the handle drags the sheet.
      enableContentPanningGesture={false}
      keyboardBehavior="interactive"
    >
      <View accessibilityLabel={t('chat.previewAttachment')} className="gap-1">
        <BottomSheetTitle numberOfLines={2}>{shown.name}</BottomSheetTitle>
        <Text size="xs" className="text-muted">{meta}</Text>
        {shown.location ? <Text size="xs" className="font-mono text-muted" selectable numberOfLines={2}>{shown.location}</Text> : null}
      </View>
      {loading ? (
        <View className="items-center py-8"><Spinner /></View>
      ) : content?.imageUri ? (
        <Image source={{ uri: content.imageUri }} style={{ width: '100%', height: bodyHeight }} contentFit="contain" accessibilityLabel={shown.name} />
      ) : editable ? (
        <StyledTextInput
          multiline
          value={draftText}
          onChangeText={(next) => setDraft({ id: shown.id, text: next })}
          accessibilityLabel={shown.name}
          placeholderTextColor={placeholder}
          keyboardAppearance={theme}
          textAlignVertical="top"
          autoCorrect={false}
          autoCapitalize="none"
          style={{ maxHeight: bodyHeight, minHeight: 160 }}
          className="rounded-2xl border border-border-strong px-3.5 py-2.5 font-mono text-sm text-foreground"
        />
      ) : text ? (
        <ScrollView style={{ maxHeight: bodyHeight }} className="rounded-2xl bg-surface" contentContainerClassName="px-3.5 py-2.5">
          <Text size="sm" className="font-mono" selectable>{text}</Text>
        </ScrollView>
      ) : (
        <Text className="py-6 text-muted">{t('chat.noPreviewContent')}</Text>
      )}
      <View className="flex-row flex-wrap justify-end gap-2 pt-2">
        {onJump ? <Button size="sm" variant="secondary" onPress={onJump}>{t('chat.jumpToMessage')}</Button> : null}
        {onExpandText && shown.kind !== 'image' && text !== null ? (
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              onExpandText(draftText);
              setDraft(null);
            }}
          >
            {t('chat.expandIntoComposer')}
          </Button>
        ) : null}
        <Button size="sm" variant={editable ? 'secondary' : 'primary'} onPress={onClose}>{t('common.close')}</Button>
        {editable && onSaveText ? (
          <Button size="sm" onPress={() => {
            onSaveText(draftText);
            setDraft(null);
          }}>{t('common.save')}</Button>
        ) : null}
      </View>
    </BottomSheet>
  );
}
