import { useRef, useState } from 'react';
import { useT, type MessageKey } from '../../i18n';
import { conversationActions, conversationList } from '../../session';
import { useStore } from '../../session/store';
import { SwatchPicker } from '../swatch-picker';
import { availableActions } from '../../session/conversationActions';
import { conversationKey, type ConversationItem } from '../../session/conversations';
import { usePins } from '../../session/useConversations';
import { useLinkStatus } from '../../session/useLinks';
import { Dialog } from '../dialog';
import { Field } from '../field';
import { Icon } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { useOpenDetail } from '../layout/use-open-detail';
import { BottomSheet, BottomSheetTitle } from '../bottom-sheet';
import { Button } from '@todex/beui/beui/components/button';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';

type Action = 'rename' | 'pin' | 'label' | 'fork' | 'retry' | 'delete';

type Props = {
  item: ConversationItem | null;
  onClose: () => void;
  /** After a delete; the chat screen leaves. */
  onDeleted?: () => void;
  /** Sends the conversation's latest message again (the open chat offers it while idle). */
  onRetry?: () => void;
};

/** The conversation menu (long press in the list, or the chat header): rename, pin, label colour, fork, delete. */
export function ConversationActionsSheet({ item, ...props }: Props) {
  // Each opening starts from a fresh menu.
  return item ? <ActionsSheet key={conversationKey(item.backendId, item.id)} item={item} {...props} /> : null;
}

function ActionsSheet({ item, onClose, onDeleted, onRetry }: Omit<Props, 'item'> & { item: ConversationItem }) {
  const t = useT();
  const pins = usePins();
  const openDetail = useOpenDetail();
  const link = useLinkStatus(item?.backendId ?? '');
  const [sheetOpen, setSheetOpen] = useState(true);
  const [dialog, setDialog] = useState<'rename' | 'delete' | 'label' | null>(null);
  // The dialog the closing sheet hands over to (the sheet's close callback must not end the menu then).
  const opening = useRef<'rename' | 'delete' | 'label' | null>(null);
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

  const labelColor = useStore(conversationList.labelColors, (colors) => colors[conversationKey(item.backendId, item.id)]);
  const rows: { action: Action; label: MessageKey; icon: 'create-outline' | 'pin-outline' | 'pricetag-outline' | 'git-branch-outline' | 'refresh' | 'trash-outline'; danger?: boolean }[] = [];
  if (onRetry) rows.push({ action: 'retry', label: 'chat.retry', icon: 'refresh' });
  if (allowed.rename) rows.push({ action: 'rename', label: 'sidebar.rename', icon: 'create-outline' });
  if (allowed.pin) rows.push({ action: 'pin', label: pinned ? 'sidebar.unpin' : 'sidebar.pin', icon: 'pin-outline' });
  // Per device, as the desktop's; private conversations leave no trace on the device.
  if (!item.ephemeral) rows.push({ action: 'label', label: 'sidebar.labelColor', icon: 'pricetag-outline' });
  if (allowed.fork) rows.push({ action: 'fork', label: 'chat.forkConversation', icon: 'git-branch-outline' });
  rows.push({ action: 'delete', label: 'common.delete', icon: 'trash-outline', danger: true });

  const choose = (action: Action) => {
    setError('');
    if (action === 'rename' || action === 'delete' || action === 'label') {
      if (action === 'rename') setTitle(item.title ?? '');
      opening.current = action;
      setSheetOpen(false);
      setDialog(action);
    } else if (action === 'pin') {
      conversationActions.togglePin(item);
      onClose();
    } else if (action === 'retry') {
      onRetry?.();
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
        {error ? <Text size="sm" className="text-destructive">{error}</Text> : null}
        <ListGroup>
          {rows.map((row) => (
            <ListGroupItem
              key={row.action}
              onPress={() => choose(row.action)}
              disabled={busy}
              prefix={<Icon name={row.icon} size={18} className={row.danger ? 'text-destructive' : 'text-foreground'} />}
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
            <Button variant="ghost" size="sm" onPress={() => { setDialog(null); onClose(); }}>{t('common.cancel')}</Button>
            <Button size="sm" disabled={busy || !title.trim()} onPress={() => { void run(() => conversationActions.rename(item, title)); }}>{t('common.save')}</Button>
          </>
        }
      >
        <Field error={error}>
          <Input value={title} onChangeText={setTitle} placeholder={t('sidebar.renameConversationPrompt')} accessibilityLabel={t('sidebar.renameConversation')} autoFocus maxLength={200} />
        </Field>
      </Dialog>

      <Dialog
        isOpen={dialog === 'label'}
        onClose={() => { setDialog(null); onClose(); }}
        title={t('sidebar.labelColor')}
        actions={
          <>
            {labelColor ? <Button variant="ghost" size="sm" onPress={() => { conversationList.setLabelColor(item.backendId, item.id, undefined); setDialog(null); onClose(); }}>{t('sidebar.labelClear')}</Button> : null}
            <Button variant="outline" size="sm" onPress={() => { setDialog(null); onClose(); }}>{t('common.close')}</Button>
          </>
        }
      >
        <SwatchPicker
          label={t('sidebar.labelColor')}
          value={labelColor}
          onChange={(color) => { conversationList.setLabelColor(item.backendId, item.id, color); setDialog(null); onClose(); }}
        />
      </Dialog>

      <Dialog
        isOpen={dialog === 'delete'}
        onClose={() => { setDialog(null); onClose(); }}
        title={t('sidebar.deleteConversationTitle')}
        description={t('sidebar.deleteConversationBody')}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => { setDialog(null); onClose(); }}>{t('common.cancel')}</Button>
            <Button variant="destructive" size="sm" disabled={busy} onPress={() => { void run(async () => { await conversationActions.delete(item); onDeleted?.(); }); }}>{t('common.delete')}</Button>
          </>
        }
      >
        {error ? <Text size="sm" className="text-destructive">{error}</Text> : null}
      </Dialog>
    </>
  );
}
