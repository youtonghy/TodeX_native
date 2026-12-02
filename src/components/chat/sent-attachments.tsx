import { Image } from 'expo-image';
import { memo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useT } from '../../i18n';
import { sentAttachments } from '../../session';
import { links } from '../../session/links';
import { receiptScope, type SentAttachment } from '../../session/sentAttachments';
import { useStore } from '../../session/store';
import { Icon } from '../icon';
import { Text } from '../text';
import { AttachmentPreviewSheet, type PreviewAttachment, type PreviewContent } from './attachment-preview';

/**
 * A sent file the preview reads from the backend (`GET /v2/workspace/file`):
 * the phone's addition, as the desktop shows only what its receipt holds.
 * Uploads outside the workspace roots are refused, and preview nothing.
 */
async function readSentFile(backendId: string, path: string): Promise<PreviewContent | null> {
  const api = links.link(backendId)?.api();
  if (!api) return null;
  const file = await api.readWorkspaceFile(path);
  if (file.dataUrl) return { imageUri: file.dataUrl };
  return typeof file.text === 'string' ? { text: file.text } : null;
}

function previewOf(backendId: string, attachment: SentAttachment): PreviewAttachment {
  const { id, kind, name, mimeType, sizeBytes, previewUrl, textContent, path } = attachment;
  const known: PreviewContent | undefined = kind === 'image' && previewUrl ? { imageUri: previewUrl }
    : textContent !== undefined ? { text: textContent } : undefined;
  return {
    id, kind, name, mimeType, sizeBytes,
    ...(path ? { location: path } : {}),
    ...(known ? { content: known } : path ? { load: () => readSentFile(backendId, path) } : {}),
  };
}

/** The desktop's 56 pt attachment tile: the thumbnail for images, else a file glyph over the name. */
function Tile({ attachment, onOpen }: { attachment: SentAttachment; onOpen: () => void }) {
  const t = useT();
  const image = attachment.kind === 'image';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('chat.openAttachment', { name: attachment.name })}
      onPress={onOpen}
      className="size-14 overflow-hidden rounded-xl border border-border bg-background active:opacity-70"
    >
      {image && attachment.previewUrl ? (
        <Image source={{ uri: attachment.previewUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <>
          <Icon name={image ? 'image' : 'document-text-outline'} size={18} className="absolute left-1.5 top-1.5 text-muted" />
          <Text size="xs" numberOfLines={1} className="absolute inset-x-1.5 bottom-1 text-muted">{attachment.name}</Text>
        </>
      )}
    </Pressable>
  );
}

/**
 * The attachments a sent message carried, under its bubble (the desktop's
 * `SentAttachmentList`); a tile opens a read-only preview. Reads its own
 * message's list, so a receipt arriving renders this row only.
 */
export const SentAttachmentList = memo(function SentAttachmentList({ backendId, conversationId, entryId }: {
  backendId: string;
  conversationId: string;
  entryId: string;
}) {
  const t = useT();
  const scope = receiptScope(backendId, conversationId);
  const attachments = useStore(sentAttachments.records, () => sentAttachments.attachmentsFor(scope, entryId));
  const [preview, setPreview] = useState<PreviewAttachment | null>(null);
  if (!attachments.length) return null;
  return (
    <>
      <View accessibilityLabel={t('chat.sentAttachments')} className="max-w-[85%] flex-row flex-wrap justify-end gap-2 self-end">
        {attachments.map((attachment) => (
          <Tile key={attachment.id} attachment={attachment} onOpen={() => setPreview(previewOf(backendId, attachment))} />
        ))}
      </View>
      <AttachmentPreviewSheet attachment={preview} onClose={() => setPreview(null)} />
    </>
  );
});
