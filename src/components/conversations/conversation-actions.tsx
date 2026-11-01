import { BottomSheet, Button, Dialog, FieldError, Input, ListGroup, Separator, TextField } from 'heroui-native';
import { Fragment, useRef, useState } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { conversationActions } from '../../session';
import { availableActions } from '../../session/conversationActions';
import { conversationKey, type ConversationItem } from '../../session/conversations';
import { usePins } from '../../session/useConversations';
import { useLinkStatus } from '../../session/useLinks';
import { Icon } from '../icon';
import { useOpenDetail } from '../layout/use-open-detail';

type Action = 'rename' | 'pin' | 'fork' | 'delete';

type Props = {
  item: ConversationItem | null;
  onClose: () => void;
  /** After a delete; the chat screen leaves. */
  onDeleted?: () => void;
};

/** The conversation menu (long press in the list, or the chat header): rename, pin, fork, delete. */
export function ConversationActionsSheet({ item, ...props }: Props) {
  // Each opening starts from a fresh menu.
  return item ? <ActionsSheet key={conversationKey(item.backendId, item.id)} item={item} {...props} /> : null;
}

function ActionsSheet({ item, onClose, onDeleted }: Omit<Props, 'item'> & { item: ConversationItem }) {
  const t = useT();
  const pins = usePins();
  const openDetail = useOpenDetail();
  const link = useLinkStatus(item?.backendId ?? '');
  const [sheetOpen, setSheetOpen] = useState(true);
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  // The dialog the closing sheet hands over to (the sheet's close callback must not end the menu then).
  const opening = useRef<'rename' | 'delete' | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const allowed = availableActions(item, link.providers);
  const pinned = pins.includes(conversationKey(item.backendId, item.id));

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      setDialog(null);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const rows: { action: Action; label: MessageKey; icon: 'create-outline' | 'pin-outline' | 'git-branch-outline' | 'trash-outline'; danger?: boolean }[] = [];
  if (allowed.rename) rows.push({ action: 'rename', label: 'sidebar.rename', icon: 'create-outline' });
  if (allowed.pin) rows.push({ action: 'pin', label: pinned ? 'sidebar.unpin' : 'sidebar.pin', icon: 'pin-outline' });
  if (allowed.fork) rows.push({ action: 'fork', label: 'chat.forkConversation', icon: 'git-branch-outline' });
  rows.push({ action: 'delete', label: 'common.delete', icon: 'trash-outline', danger: true });

  const choose = (action: Action) => {
    setError('');
    if (action === 'rename' || action === 'delete') {
      if (action === 'rename') setTitle(item.title ?? '');
      opening.current = action;
      setSheetOpen(false);
      setDialog(action);
    } else if (action === 'pin') {
      conversationActions.togglePin(item);
      onClose();
    } else {
      void run(async () => {
        const id = await conversationActions.fork(item);
        openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: item.backendId, conversationId: id } });
      });
    }
  };

  return (
    <>
      <BottomSheet
        isOpen={sheetOpen}
        onOpenChange={(open) => {
          if (open) return;
          setSheetOpen(false);
          if (!opening.current) onClose();
          opening.current = null;
        }}
      >
        <BottomSheet.Portal>
          <BottomSheet.Overlay />
          <BottomSheet.Content>
            <BottomSheet.Title className="mb-3" numberOfLines={1}>{item.title || t('conversations.actions')}</BottomSheet.Title>
            {error ? <FieldError isInvalid className="mb-2">{error}</FieldError> : null}
            <ListGroup>
              {rows.map((row, index) => (
                <Fragment key={row.action}>
                  {index > 0 ? <Separator className="mx-4" /> : null}
                  <ListGroup.Item onPress={() => choose(row.action)} disabled={busy}>
                    <ListGroup.ItemPrefix>
                      <Icon name={row.icon} size={18} className={row.danger ? 'text-danger' : 'text-foreground'} />
                    </ListGroup.ItemPrefix>
                    <ListGroup.ItemContent>
                      <ListGroup.ItemTitle className={row.danger ? 'text-danger' : undefined}>{t(row.label)}</ListGroup.ItemTitle>
                    </ListGroup.ItemContent>
                  </ListGroup.Item>
                </Fragment>
              ))}
            </ListGroup>
          </BottomSheet.Content>
        </BottomSheet.Portal>
      </BottomSheet>

      <Dialog isOpen={dialog === 'rename'} onOpenChange={(open) => { if (!open) { setDialog(null); onClose(); } }}>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content>
            <Dialog.Title className="mb-3">{t('sidebar.renameConversation')}</Dialog.Title>
            <TextField isInvalid={Boolean(error)}>
              <Input value={title} onChangeText={setTitle} placeholder={t('sidebar.renameConversationPrompt')} autoFocus maxLength={200} />
              <FieldError>{error}</FieldError>
            </TextField>
            <View className="mt-5 flex-row justify-end gap-3">
              <Button variant="ghost" size="sm" onPress={() => { setDialog(null); onClose(); }}>{t('common.cancel')}</Button>
              <Button size="sm" isDisabled={busy || !title.trim()} onPress={() => { void run(() => conversationActions.rename(item, title)); }}>{t('common.save')}</Button>
            </View>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog>

      <Dialog isOpen={dialog === 'delete'} onOpenChange={(open) => { if (!open) { setDialog(null); onClose(); } }}>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content>
            <View className="mb-5 gap-1.5">
              <Dialog.Title>{t('sidebar.deleteConversationTitle')}</Dialog.Title>
              <Dialog.Description>{t('sidebar.deleteConversationBody')}</Dialog.Description>
              {error ? <FieldError isInvalid>{error}</FieldError> : null}
            </View>
            <View className="flex-row justify-end gap-3">
              <Button variant="ghost" size="sm" onPress={() => { setDialog(null); onClose(); }}>{t('common.cancel')}</Button>
              <Button
                variant="danger"
                size="sm"
                isDisabled={busy}
                onPress={() => { void run(async () => { await conversationActions.delete(item); onDeleted?.(); }); }}
              >
                {t('common.delete')}
              </Button>
            </View>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog>
    </>
  );
}
