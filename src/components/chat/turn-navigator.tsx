import { outlineTurns, type TurnOutline } from '@todex/protocol/turnOutline';
import { useRef } from 'react';
import type { BottomSheetScrollViewMethods } from '@gorhom/bottom-sheet';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { BottomSheet, BottomSheetScrollView, BottomSheetTitle } from '../bottom-sheet';
import { Spinner } from '../spinner';
import { Text } from '../text';
import type { ChatItem } from './timeline-item';

/**
 * A turn as the navigator lists it (the desktop's `ChatTurn`): `id` is the
 * user row's list id once that turn's history is loaded; an unloaded turn has
 * only its prompt's `sequence`, and picking it pages history in.
 */
export type ChatTurn = { key: string; id?: string; sequence?: number; preview: string };

/**
 * The navigator's turns (the desktop's `chatTurns`): the loaded user rows
 * plus the outline's prompts whose history is not loaded, oldest first.
 * `items` are the chat's rows, newest first.
 */
export function chatTurns(items: readonly ChatItem[], outline: TurnOutline | null): ChatTurn[] {
  const loaded: { id: string; sequence?: number; preview: string }[] = [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.type !== 'entry' || item.entry.kind !== 'outgoing') continue;
    const sequence = item.entry.firstSequence ?? item.entry.sequence;
    loaded.push({ id: item.id, ...(sequence !== undefined ? { sequence } : {}), preview: item.entry.subtitle.trim() });
  }
  return outlineTurns(outline ?? undefined, loaded).map((turn) => ({
    key: turn.id ?? `turn-sequence-${turn.sequence ?? 0}`,
    ...(turn.id !== undefined ? { id: turn.id } : {}),
    ...(turn.sequence !== undefined ? { sequence: turn.sequence } : {}),
    preview: turn.preview,
  }));
}

/** The index in `items` (newest first) of the user row whose prompt is at `sequence`, or -1. */
export function turnRowIndex(items: readonly ChatItem[], sequence: number): number {
  return items.findIndex((item) => item.type === 'entry' && item.entry.kind === 'outgoing'
    && (item.entry.firstSequence ?? item.entry.sequence) === sequence);
}

/**
 * The conversation's turns in a sheet (the desktop's `TurnNavigator`, a dot
 * rail there): each prompt, numbered, oldest first; picking one jumps to it,
 * paging its history in first when it is not loaded. Opens at the newest.
 */
export function TurnNavigatorSheet({ isOpen, onClose, turns, loading, onSelect }: {
  isOpen: boolean;
  onClose: () => void;
  turns: readonly ChatTurn[];
  /** The outline is still being read. */
  loading: boolean;
  onSelect: (turn: ChatTurn) => void;
}) {
  const t = useT();
  const scrollRef = useRef<BottomSheetScrollViewMethods>(null);
  // Lands on the newest turn once per opening; labels arriving later leave the scroll alone.
  const landed = useRef(false);
  return (
    <BottomSheet isOpen={isOpen} onOpenChange={(open) => { if (!open) { landed.current = false; onClose(); } }}>
      <View className="flex-row items-center gap-2 pb-1">
        <BottomSheetTitle className="flex-1">{t('chat.turnNav')}</BottomSheetTitle>
        {loading ? <Spinner size="small" accessibilityLabel={t('chat.turnNavLoading')} /> : null}
      </View>
      {turns.length === 0 ? (
        <Text size="sm" className="py-4 text-muted">{loading ? t('chat.turnNavLoading') : t('chat.turnNavEmpty')}</Text>
      ) : (
        <BottomSheetScrollView
          ref={scrollRef}
          style={{ maxHeight: 420 }}
          onContentSizeChange={() => {
            if (landed.current) return;
            landed.current = true;
            scrollRef.current?.scrollToEnd({ animated: false });
          }}
        >
          {turns.map((turn, index) => {
            const label = t('chat.turnNavItem', { index: index + 1 });
            return (
              <Pressable
                key={turn.key}
                accessibilityRole="button"
                accessibilityLabel={turn.preview ? `${label}, ${turn.preview}` : label}
                onPress={() => onSelect(turn)}
                className="gap-0.5 rounded-lg px-2 py-2 active:bg-surface"
              >
                <Text size="xs" className="text-muted" style={{ fontVariant: ['tabular-nums'] }}>{label}</Text>
                <Text size="sm" numberOfLines={2}>{turn.preview || label}</Text>
              </Pressable>
            );
          })}
        </BottomSheetScrollView>
      )}
    </BottomSheet>
  );
}
