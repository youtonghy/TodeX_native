import { useRef, useState } from 'react';
import { useT, type MessageKey } from '../../i18n';
import { conversationActions } from '../../session';
import { availableActions } from '../../session/conversationActions';
import { conversationKey, type ConversationItem } from '../../session/conversations';
import { usePins } from '../../session/useConversations';
import { useLinkStatus } from '../../session/useLinks';
import { Dialog } from '../dialog';
import { Field } from '../field';
import { Icon } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { BottomSheet, BottomSheetTitle } from '../ui/bottomsheet';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Text } from '../ui/text';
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
        <BottomSheetTitle className="mb-1" numberOfLines={1}>{item.title || t('conversations.actions')}</BottomSheetTitle>
        {error ? <Text variant="body-2" className="text-destructive">{error}</Text> : null}
        <ListGroup>
          {rows.map((row) => (
            <ListGroupItem
              key={row.action}
              onPress={() => choose(row.action)}
              disabled={busy}
              prefix={<Icon name={row.icon} size={18} className={row.danger ? 'text-destructive' : 'text-text-primary'} />}
              title={t(row.label)}
              titleClassName={row.danger ? 'text-destructive' : undefined}
            />
          ))}
        </ListGroup>
      </BottomSheet>

      <Dialog
        isOpen={dialog === 'rename'}
        onClose={() => { setDialog(null); onClose(); }}
        title={t('sidebar.renameConversation')}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => { setDialog(null); onClose(); }}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button size="sm" isDisabled={busy || !title.trim()} onPress={() => { void run(() => conversationActions.rename(item, title)); }}><ButtonText>{t('common.save')}</ButtonText></Button>
          </>
        }
      >
        <Field error={error}>
          <Input>
            <InputField
              value={title}
              onChangeText={setTitle}
              placeholder={t('sidebar.renameConversationPrompt')}
              accessibilityLabel={t('sidebar.renameConversation')}
              autoFocus
              maxLength={200}
            />
          </Input>
        </Field>
      </Dialog>

      <Dialog
        isOpen={dialog === 'delete'}
        onClose={() => { setDialog(null); onClose(); }}
        title={t('sidebar.deleteConversationTitle')}
        description={t('sidebar.deleteConversationBody')}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => { setDialog(null); onClose(); }}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button
              variant="destructive"
              size="sm"
              isDisabled={busy}
              onPress={() => { void run(async () => { await conversationActions.delete(item); onDeleted?.(); }); }}
            >
              <ButtonText>{t('common.delete')}</ButtonText>
            </Button>
          </>
        }
      >
        {error ? <Text variant="body-2" className="text-destructive">{error}</Text> : null}
      </Dialog>
    </>
  );
}
