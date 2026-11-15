import type { TimelineEntry } from '@todex/protocol/mobileParity';
import type { ProviderKind } from '@todex/protocol/v2';
import * as Clipboard from 'expo-clipboard';
import { memo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { modelCatalog } from '../../session';
import { providerNoticeText, providerTriggerText } from '../../session/chatItems';
import { useStore } from '../../session/store';
import { useLinkStatus } from '../../session/useLinks';
import { Icon } from '../icon';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { Markdown } from './markdown';

export { providerNoticeText, providerTriggerText };

export type ChatItem =
  | { type: 'entry'; id: string; entry: TimelineEntry; lastOfTurn: boolean }
  | { type: 'executionGroup'; id: string; entries: TimelineEntry[]; active: boolean; awaitingApproval: boolean }
  | { type: 'loadEarlier'; id: string }
  | { type: 'replying'; id: string };

function Bubble({ entry }: { entry: TimelineEntry }) {
  return (
    <View className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-secondary px-4 py-2.5">
      <Text className="text-secondary-foreground" selectable>{entry.subtitle || entry.title}</Text>
    </View>
  );
}

function Reply({ entry, lastOfTurn }: { entry: TimelineEntry; lastOfTurn: boolean }) {
  const t = useT();
  const text = entry.subtitle || entry.title;
  return (
    <View className="gap-1">
      <Markdown text={text} />
      {lastOfTurn ? (
        <Button size="icon" variant="ghost" className="self-start" accessibilityLabel={t('chat.copyReply')} onPress={() => { void Clipboard.setStringAsync(text); }}>
          <Icon name="copy-outline" size={15} className="text-muted-foreground" />
        </Button>
      ) : null}
    </View>
  );
}

function ProviderSystemLine({ entry, backendId, provider }: { entry: TimelineEntry; backendId?: string; provider?: ProviderKind }) {
  const t = useT();
  const link = useLinkStatus(backendId ?? '');
  useStore(modelCatalog.live);
  const agentName = (backendId && provider ? link.providers.find((item) => item.id === provider)?.displayName : undefined) || 'Claude Code';
  const resolveModelName = (modelId: string) => {
    if (!backendId || !provider) return modelId;
    return modelCatalog.models(backendId, provider).find((model) => model.id === modelId)?.displayName || modelId;
  };
  const notice = providerTriggerText(entry, t, agentName) ?? providerNoticeText(entry, t, { agentName, resolveModelName });
  if (!notice) return null;
  return (
    <View className="px-1">
      <Text size="sm" className="text-center text-muted-foreground" selectable>{notice}</Text>
    </View>
  );
}

function SystemLine({ entry, backendId, provider }: { entry: TimelineEntry; backendId?: string; provider?: ProviderKind }) {
  const t = useT();
  if (entry.detailLocked) {
    return (
      <View className="flex-row items-center gap-2">
        <Icon name="lock-closed-outline" size={14} className="text-muted-foreground" />
        <Text size="sm" className="flex-1 text-muted-foreground">{t('chat.lockedRow')}</Text>
      </View>
    );
  }
  if (entry.providerTrigger || entry.providerNotice) {
    return <ProviderSystemLine entry={entry} backendId={backendId} provider={provider} />;
  }
  const error = entry.category === 'error';
  return (
    <View className={error ? 'rounded-lg bg-destructive/10 px-3 py-2' : 'px-1'}>
      <Text size="sm" className={error ? 'text-destructive' : 'text-muted-foreground'} selectable>
        {[entry.title, entry.subtitle].filter(Boolean).join(' · ')}
      </Text>
    </View>
  );
}

/** A plan the agent handed in for approval (Claude `ExitPlanMode`, a plan
 * review): its own row, readable above the approval card and after it is
 * answered (the desktop's `PlanReviewCard`). */
function PlanCard({ plan }: { plan: string }) {
  const t = useT();
  return (
    <View className="gap-2 rounded-xl border border-border px-3 py-2.5" accessibilityLabel={t('chat.planReview')}>
      <View className="flex-row items-center gap-1.5">
        <Icon name="document-text-outline" size={14} className="text-muted-foreground" />
        <Text size="sm" className="font-medium text-muted-foreground">{t('chat.planReview')}</Text>
      </View>
      <Markdown text={plan} />
    </View>
  );
}

/** Folded steps of a turn: thinking, tool calls, approvals. */
/** The timeline titles approval rows in Chinese (`mobileParity`); rows tied to a request get the localized name. */
const stepTitle = (entry: TimelineEntry, t: ReturnType<typeof useT>) => (
  entry.category === 'reasoning' ? t('chat.thinking') : entry.requestId !== undefined ? t('chat.permissionApproval') : entry.title
);

function ExecutionGroup({ entries, active, awaitingApproval }: { entries: TimelineEntry[]; active: boolean; awaitingApproval: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const latest = entries[entries.length - 1];
  return (
    <View className="rounded-xl border border-border px-3 py-2">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)} className="flex-row items-center gap-2">
        {awaitingApproval ? <Icon name="hand-left-outline" size={14} className="text-warning" />
          : active ? <Spinner size="small" /> : <Icon name="construct-outline" size={14} className="text-muted-foreground" />}
        <Text size="sm" className={`flex-1 font-medium ${awaitingApproval ? 'text-warning' : ''}`} numberOfLines={1}>
          {awaitingApproval ? t('chat.pendingApproval') : active && latest?.category === 'reasoning' ? t('chat.thinking') : t('chat.workProcess')}
        </Text>
        <Text size="xs" className="text-muted-foreground">{t('chat.steps', { count: entries.length })}</Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-muted-foreground" />
      </Pressable>
      {open ? (
        <View className="mt-2 gap-2">
          {entries.map((entry) => (
            <View key={entry.id} className="gap-0.5">
              <Text size="xs" className="font-medium">{stepTitle(entry, t)}</Text>
              {entry.subtitle ? <Text size="xs" className="text-muted-foreground" numberOfLines={6} selectable>{entry.subtitle}</Text> : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export const TimelineItem = memo(function TimelineItem({ item, backendId, provider, onLoadEarlier, loadingEarlier }: {
  item: ChatItem;
  backendId?: string;
  provider?: ProviderKind;
  onLoadEarlier: () => void;
  loadingEarlier: boolean;
}) {
  const t = useT();
  if (item.type === 'loadEarlier') {
    return (
      <Button size="sm" variant="ghost" className="self-center" isDisabled={loadingEarlier} onPress={onLoadEarlier}>
        {loadingEarlier ? <ButtonSpinner /> : <ButtonText>{t('chat.loadEarlier')}</ButtonText>}
      </Button>
    );
  }
  if (item.type === 'replying') {
    return (
      <View className="flex-row items-center gap-2">
        <Spinner size="small" />
        <Text size="sm" className="text-muted-foreground">{t('chat.replying')}</Text>
      </View>
    );
  }
  if (item.type === 'executionGroup') return <ExecutionGroup entries={item.entries} active={item.active} awaitingApproval={item.awaitingApproval} />;
  const { entry } = item;
  if (entry.kind === 'outgoing') return <Bubble entry={entry} />;
  if (entry.kind === 'incoming' && !entry.detailLocked) return <Reply entry={entry} lastOfTurn={item.lastOfTurn} />;
  if (entry.plan !== undefined && !entry.detailLocked) return <PlanCard plan={entry.plan} />;
  return <SystemLine entry={entry} backendId={backendId} provider={provider} />;
});
