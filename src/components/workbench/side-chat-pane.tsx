import type { ProviderKind } from '@todex/protocol/v2';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Menu, MenuContent, MenuItem } from '@todex/beui/beui/components/menu';
import { useT } from '../../i18n';
import { conversationList, liveTranscripts, notifications } from '../../session';
import type { ChatTarget } from '../../session/chat';
import { composerMemory } from '../../session/composerDrafts';
import { NONE_WORKSPACE_ID, conversationKey, listedConversation, type ConversationItem } from '../../session/conversations';
import { liveDraftKey } from '../../session/liveTranscripts';
import { smartWorkMode } from '../../session/smartWorkMode';
import { useStore } from '../../session/store';
import { useWantTitles } from '../../session/useConversations';
import { workbenchTabs, type WorkbenchItem } from '../../session/workbenchTabs';
import { BottomSheet, BottomSheetScrollView, BottomSheetTextInput, BottomSheetTitle } from '../bottom-sheet';
import { ChatView, useChatSession } from '../chat/chat-view';
import { Icon, iconSource } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { MenuButton } from '../menu-button';
import { useNotify } from '../notify';
import { Spinner } from '../spinner';
import { Text } from '../text';
import type { WorkbenchTarget } from './workbench-panel';

/** What a side chat tab's draft is kept under (composer text, Smart work mode, its pending link): its own, not the workspace's new-conversation draft. */
export function sideDraftKey(itemId: string): string {
  return `side:${itemId}`;
}

/**
 * A new side chat follows the main conversation through a live transcript
 * (the desktop's `createSideChat`); a private main conversation is not
 * followed, since its content never leaves it.
 */
export function linkNewSideChat(target: WorkbenchTarget, itemId: string): void {
  liveTranscripts.linkDraft(target.backendId, sideDraftKey(itemId), target.conversationId);
}

/** Forgets what a side chat tab's draft held (on a new chat, a pick, or closing the tab). */
export function dropSideDraft(backendId: string, itemId: string): void {
  const key = sideDraftKey(itemId);
  composerMemory.drop(backendId, key);
  smartWorkMode.clearConversation(backendId, key);
  liveTranscripts.unlinkDraft(backendId, key);
}

/**
 * A workbench tab with a second conversation of the main one's workspace,
 * running beside it (the desktop's `SideChatPane`): its title picks which
 * conversation it shows (or a new one), the link beside it says whether it
 * follows the main conversation live, and the chat sits below. A
 * conversation is shown in one place at a time: subscriptions are per
 * socket, so a second chat of it here would cut the first one's.
 */
export function SideChatPane({ target, item, scope, visible, onClose, onLeave }: {
  target: WorkbenchTarget;
  item: WorkbenchItem;
  scope: string;
  /** The tab is selected and the workbench is on screen. */
  visible: boolean;
  onClose: () => void;
  onLeave?: () => void;
}) {
  const t = useT();
  const { backendId } = target;
  const draftKey = sideDraftKey(item.id);
  const conversationId = item.conversationId ?? '';
  const conversation = useStore(conversationList.byBackend, (all) => (conversationId ? all[backendId]?.conversations.find((entry) => entry.id === conversationId) : undefined));
  const main = useStore(conversationList.byBackend, (all) => all[backendId]?.conversations.find((entry) => entry.id === target.conversationId));
  const loaded = useStore(conversationList.byBackend, (all) => (all[backendId]?.loadedAt ?? 0) > 0);
  // Picking or starting another chat mounts a new session; the draft that
  // becomes a conversation keeps its own.
  const [generation, setGeneration] = useState(0);
  const inMain = conversationId !== '' && conversationId === target.conversationId;
  const gone = conversationId !== '' && loaded && (!conversation || Boolean(conversation.manifest.archivedAt));

  const startNew = () => {
    dropSideDraft(backendId, item.id);
    workbenchTabs.setChat(scope, item.id, undefined);
    linkNewSideChat(target, item.id);
    setGeneration((value) => value + 1);
  };
  const pick = (picked: string) => {
    if (workbenchTabs.setChat(scope, item.id, picked) !== item.id) return;
    dropSideDraft(backendId, item.id);
    setGeneration((value) => value + 1);
  };

  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-1 border-b border-border px-2">
        <ConversationPicker
          backendId={backendId}
          workspaceId={main?.workspaceId ?? target.workspaceId}
          mainId={target.conversationId}
          current={conversation}
          onPick={pick}
          onNew={startNew}
        />
        {!inMain && !gone && !conversation?.manifest.parentConversationId ? (
          <LiveLinkControl backendId={backendId} sideId={conversationId} draftKey={draftKey} main={main} />
        ) : null}
      </View>
      {inMain ? (
        <SideNotice icon="chatbubble-outline" title={t('sideChat.inMainTitle')} body={t('sideChat.inMainBody')}>
          <Button size="sm" startIcon={iconSource('add')} onPress={startNew}>{t('sideChat.newChat')}</Button>
        </SideNotice>
      ) : gone ? (
        <SideNotice icon="chatbubble-outline" title={t('sideChat.missingTitle')} body={t('sideChat.missingBody')}>
          <Button size="sm" startIcon={iconSource('add')} onPress={startNew}>{t('sideChat.newChat')}</Button>
          <Button size="sm" variant="outline" startIcon={iconSource('close')} onPress={onClose}>{t('sideChat.closeTab')}</Button>
        </SideNotice>
      ) : conversationId && !conversation ? (
        <View className="flex-1 items-center justify-center"><Spinner /></View>
      ) : (
        <SideChat
          key={generation}
          target={target}
          scope={scope}
          itemId={item.id}
          conversation={conversation}
          main={main}
          visible={visible}
          onLeave={onLeave}
        />
      )}
    </View>
  );
}

function SideNotice({ icon, title, body, children }: { icon: 'chatbubble-outline'; title: string; body: string; children: ReactNode }) {
  return (
    <View className="flex-1 items-center justify-center gap-3 p-6">
      <Icon name={icon} size={28} className="text-muted" />
      <Text className="text-center font-semibold">{title}</Text>
      <Text size="sm" className="text-center text-muted">{body}</Text>
      <View className="flex-row flex-wrap justify-center gap-2">{children}</View>
    </View>
  );
}

/** The side chat's session: a draft (from the main conversation's agent and workspace) or the conversation picked. */
function SideChat({ target, scope, itemId, conversation, main, visible, onLeave }: {
  target: WorkbenchTarget;
  scope: string;
  itemId: string;
  conversation: ConversationItem | undefined;
  main: ConversationItem | undefined;
  visible: boolean;
  onLeave?: () => void;
}) {
  const t = useT();
  const { backendId } = target;
  const draftKey = sideDraftKey(itemId);
  // Fixed for this session: a draft that becomes a conversation keeps it.
  const [chat] = useState<{ target: ChatTarget; provider: ProviderKind }>(() => {
    if (conversation) {
      return {
        target: {
          kind: 'conversation', conversationId: conversation.id, workspaceId: conversation.workspaceId, lastSequence: conversation.lastSequence,
          running: conversation.status === 'running' || conversation.status === 'waiting_permission', readOnly: conversation.legacyPlaintext,
          provider: conversation.manifest.provider,
        },
        provider: conversation.manifest.provider,
      };
    }
    const workspaceId = main?.workspaceId ?? (target.workspaceId || NONE_WORKSPACE_ID);
    const provider = main?.manifest.provider ?? 'codex';
    return {
      target: { kind: 'draft', workspaceId, workspacePath: target.workspacePath, scratch: workspaceId === NONE_WORKSPACE_ID, provider },
      provider,
    };
  });
  const [provider, setProvider] = useState(chat.provider);
  const session = useChatSession(backendId, chat.target, {
    draftKey,
    onCreated: (conversationId) => {
      workbenchTabs.setChat(scope, itemId, conversationId);
      liveTranscripts.adopt(backendId, draftKey, conversationId);
    },
    // A side chat that follows another conversation brings its file up to date before every send.
    promptExtras: async (id, conversationId) => {
      if (!liveTranscripts.get(id, conversationId)) return [];
      await liveTranscripts.sync(id, conversationId);
      return liveTranscripts.promptContent(id, conversationId);
    },
    onPromptAccepted: (id, conversationId, extras) => {
      for (const extra of extras) if (extra.type === 'file') liveTranscripts.announced(id, conversationId, extra.path);
    },
  });
  const sideId = useStore(session.state, (state) => state.conversationId);
  const draft = chat.target.kind === 'draft' && !sideId;
  const switchProvider = useMemo(() => (draft
    ? (next: ProviderKind) => { if (session.switchDraftProvider(next)) setProvider(next); }
    : undefined), [draft, session]);

  // On screen it is read, its alerts stay quiet, and its live transcript stays current.
  useEffect(() => {
    if (!visible || !sideId) return undefined;
    const stopNotify = notifications.view({ backendId, conversationId: sideId });
    const stopVisible = liveTranscripts.watchVisible(backendId, sideId);
    return () => {
      stopVisible();
      stopNotify();
    };
  }, [backendId, sideId, visible]);

  return (
    <ChatView
      session={session}
      backendId={backendId}
      target={chat.target}
      provider={provider}
      onProviderChange={switchProvider}
      workspacePath={conversation?.manifest.workspace ?? target.workspacePath}
      title={conversation?.title || t('chat.newConversation')}
      draftKey={draftKey}
      visible={visible}
      focusSideChatWhenVisible
      onLeave={onLeave}
      dense
    />
  );
}

/** The side chat's title: a searchable list of the workspace's other conversations, and "New chat". */
function ConversationPicker({ backendId, workspaceId, mainId, current, onPick, onNew }: {
  backendId: string;
  workspaceId: string;
  mainId: string;
  current: ConversationItem | undefined;
  onPick: (conversationId: string) => void;
  onNew: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const conversations = useStore(conversationList.byBackend, (all) => all[backendId]?.conversations);
  const candidates = useMemo(() => (conversations ?? [])
    .filter((entry) => (
      entry.workspaceId === workspaceId && entry.id !== mainId && entry.id !== current?.id
      && listedConversation(entry) && !entry.ephemeral
    ))
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)), [conversations, current?.id, mainId, workspaceId]);
  useWantTitles(backendId, open ? candidates.map((entry) => entry.id) : []);
  const needle = query.trim().toLowerCase();
  const shown = needle ? candidates.filter((entry) => (entry.title ?? '').toLowerCase().includes(needle)) : candidates;
  const title = current?.title || t('chat.newConversation');
  const close = () => {
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('sideChat.pickConversation')}
        onPress={() => setOpen(true)}
        className="min-w-0 shrink flex-row items-center gap-1 rounded-xl px-2 py-1 active:bg-surface"
      >
        <Text numberOfLines={1} className="shrink font-medium">{title}</Text>
        <Icon name="chevron-down" size={16} className="text-muted" />
      </Pressable>
      <View className="flex-1" />
      <BottomSheet isOpen={open} onOpenChange={(next) => { if (!next) close(); }} keyboardBehavior="extend">
        <BottomSheetTitle className="pb-1">{t('sideChat.pickConversation')}</BottomSheetTitle>
        <BottomSheetTextInput value={query} onChangeText={setQuery} placeholder={t('sideChat.search')} accessibilityLabel={t('sideChat.search')} />
        <BottomSheetScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
          <ListGroup>
            <ListGroupItem
              prefix={<Icon name="add" size={18} className="text-muted" />}
              title={t('sideChat.newChat')}
              onPress={() => {
                close();
                onNew();
              }}
            />
            {shown.map((entry) => (
              <ListGroupItem
                key={conversationKey(entry.backendId, entry.id)}
                prefix={<Icon name="chatbubble-outline" size={18} className="text-muted" />}
                title={entry.title || t('chat.untitledConversation')}
                truncate
                onPress={() => {
                  close();
                  onPick(entry.id);
                }}
              />
            ))}
          </ListGroup>
          {needle && !shown.length ? <Text size="sm" className="px-2 py-4 text-center text-muted">{t('sideChat.noMatch')}</Text> : null}
        </BottomSheetScrollView>
      </BottomSheet>
    </>
  );
}

/** Whether the side chat follows another conversation live, with link, relink and unlink. */
function LiveLinkControl({ backendId, sideId, draftKey, main }: {
  backendId: string;
  /** '' while the side chat is a draft. */
  sideId: string;
  draftKey: string;
  main: ConversationItem | undefined;
}) {
  const t = useT();
  const notify = useNotify();
  const saved = useStore(liveTranscripts.links, (all) => (sideId ? all[conversationKey(backendId, sideId)] : undefined));
  const pending = useStore(liveTranscripts.drafts, (all) => (sideId ? undefined : all[liveDraftKey(backendId, draftKey)]));
  const link = saved ?? pending;
  const source = useStore(conversationList.byBackend, (all) => (link ? all[backendId]?.conversations.find((entry) => entry.id === link.sourceConversationId) : undefined));
  const linkable = main && main.id !== sideId && !main.ephemeral ? main : undefined;
  const linkTo = (sourceId: string) => {
    const refusal = sideId ? liveTranscripts.link(backendId, sideId, sourceId) : liveTranscripts.linkDraft(backendId, draftKey, sourceId);
    if (refusal) notify({ status: 'warning', title: t('sideChat.linkRefused') });
  };
  const unlink = () => {
    if (sideId) liveTranscripts.unlink(backendId, sideId);
    else liveTranscripts.unlinkDraft(backendId, draftKey);
  };

  if (!link) {
    return linkable ? (
      <Button size="icon" variant="ghost" accessibilityLabel={t('sideChat.link')} onPress={() => { linkTo(linkable.id); }} icon={iconSource('link-outline')} />
    ) : null;
  }
  const sourceTitle = source?.title || link.sourceTitle || t('chat.newConversation');
  return (
    <Menu>
      <MenuButton size="sm" variant="secondary" accessibilityLabel={t('sideChat.linked', { title: sourceTitle })} startIcon={iconSource('link-outline')} className="max-w-44">
        {sourceTitle}
      </MenuButton>
      <MenuContent align="end" width={260}>
        <Text size="sm" className="px-3 pb-2 pt-1 text-muted">{t('sideChat.linkedHint', { title: sourceTitle })}</Text>
        {linkable && linkable.id !== link.sourceConversationId ? (
          <MenuItem icon={iconSource('link-outline')} onSelect={() => { linkTo(linkable.id); }}>{t('sideChat.relink')}</MenuItem>
        ) : null}
        <MenuItem icon={iconSource('unlink-outline')} onSelect={unlink}>{t('sideChat.unlink')}</MenuItem>
      </MenuContent>
    </Menu>
  );
}
