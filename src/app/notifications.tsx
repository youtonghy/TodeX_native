import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { relativeTime } from '../components/format';
import { ListGroup, ListGroupItem } from '../components/list-group';
import { useOpenDetail } from '../components/layout/use-open-detail';
import { Text } from '../components/text';
import { useNow } from '../components/use-now';
import { useT, type MessageKey } from '../i18n';
import { conversationList } from '../session';
import { notificationFeed, type FeedItem, type FeedStatus } from '../session/notificationFeed';
import { useStore } from '../session/store';

type Tab = 'all' | 'conversation' | 'system';
const TABS: readonly { id: Tab; label: MessageKey }[] = [
  { id: 'all', label: 'notify.tabAll' },
  { id: 'conversation', label: 'notify.tabConversations' },
  { id: 'system', label: 'notify.tabSystem' },
];

const STATUS_DOT: Record<FeedStatus, string> = {
  neutral: 'bg-muted',
  information: 'bg-primary',
  success: 'bg-success',
  error: 'bg-destructive',
};

/**
 * The notification history (the desktop's notification centre in the
 * sidebar header, `AppSidebar` over `session/notificationFeed.ts`): every
 * notice and every conversation alert raised out of sight, newest first,
 * under All / Conversations / System tabs. A tap marks an entry read and
 * opens its conversation. Entries read back from storage carry no
 * conversation text: they name the conversation (its title once decrypted)
 * and what happened.
 */
export default function NotificationsScreen() {
  const t = useT();
  const openDetail = useOpenDetail();
  const items = useStore(notificationFeed.items);
  const lists = useStore(conversationList.byBackend);
  const now = useNow(true);
  const [tab, setTab] = useState<Tab>('all');
  const unread = items.filter((item) => !item.read).length;
  const shown = useMemo(() => (tab === 'all' ? items : items.filter((item) => item.kind === tab)), [items, tab]);

  // Restored entries are named by their conversation's title, decrypted only once something shows it.
  useEffect(() => {
    const wanted = new Map<string, string[]>();
    for (const item of shown) {
      if (!item.restored || !item.backendId || !item.conversationId) continue;
      wanted.set(item.backendId, [...(wanted.get(item.backendId) ?? []), item.conversationId]);
    }
    for (const [backendId, ids] of wanted) conversationList.wantTitles(backendId, ids);
  }, [shown]);

  const titleOf = (item: FeedItem) => {
    if (!item.restored) return item.title;
    const conversation = item.backendId ? lists[item.backendId]?.conversations.find((entry) => entry.id === item.conversationId) : undefined;
    return conversation?.title?.trim() || t('notify.restoredConversation');
  };
  const descriptionOf = (item: FeedItem) => {
    if (!item.restored) return item.description;
    if (item.kind !== 'conversation') return item.description;
    return item.status === 'success' ? t('notify.restoredReply') : item.status === 'error' ? t('notify.restoredFailed') : t('notify.restoredRequest');
  };
  const press = (item: FeedItem) => {
    notificationFeed.markRead(item.id);
    if (item.kind !== 'conversation' || !item.backendId || !item.conversationId) return;
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: item.backendId, conversationId: item.conversationId } });
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: t('notify.center'),
          headerRight: () => (
            <Button className="self-center" size="sm" variant="ghost" disabled={!unread} onPress={() => notificationFeed.markAllRead()}>
              {t('notify.markAllRead')}
            </Button>
          ),
        }}
      />
      <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="gap-3 px-4 pb-10 pt-2">
        <Tabs value={tab} onValueChange={(value) => setTab(TABS.find((item) => item.id === value)?.id ?? 'all')}>
          <TabsList>
            {TABS.map((item) => <TabsTrigger key={item.id} value={item.id}>{t(item.label)}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        <Text size="sm" className="px-1 text-muted">{unread ? t('notify.unreadCount', { count: unread }) : t('notify.noUnread')}</Text>
        {shown.length ? (
          <ListGroup>
            {shown.map((item) => {
              const title = titleOf(item);
              const description = descriptionOf(item);
              const time = relativeTime(item.at, now);
              const opens = item.kind === 'conversation' && Boolean(item.conversationId);
              return (
                <ListGroupItem
                  key={item.id}
                  prefix={<View className={`size-2.5 rounded-full ${STATUS_DOT[item.status]}`} />}
                  title={(
                    <View className="flex-row items-center gap-2">
                      <Text numberOfLines={1} className={`flex-1 ${item.read ? '' : 'font-semibold'}`}>{title}</Text>
                      <Text size="xs" className="text-muted">{time}</Text>
                    </View>
                  )}
                  description={description || undefined}
                  truncate
                  suffix={item.read ? undefined : <View accessibilityLabel={t('notify.unread')} className="size-2 rounded-full bg-primary" />}
                  accessibilityLabel={[title, description, time, item.read ? '' : t('notify.unread'), opens ? t('notify.openConversation') : ''].filter(Boolean).join(', ')}
                  onPress={() => press(item)}
                />
              );
            })}
          </ListGroup>
        ) : (
          <View className="items-center gap-1 py-12">
            <Text className="font-medium">{t('notify.empty')}</Text>
            <Text size="sm" className="text-center text-muted">{t('notify.emptyHint')}</Text>
          </View>
        )}
      </ScrollView>
    </>
  );
}
