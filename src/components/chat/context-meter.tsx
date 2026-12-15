import type { ProviderModelDescriptor } from '@todex/protocol/v2';
import { useState } from 'react';
import { Keyboard, Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import type { ChatSession } from '../../session/chat';
import { contextSegments, contextShare, contextWindowOf } from '../../session/contextUsage';
import { useStore } from '../../session/store';
import { Button } from '@todex/beui/beui/components/button';
import { BottomSheet, BottomSheetTitle } from '../bottom-sheet';
import { formatTokens } from '../format';
import { ProviderLimits, useProviderQuota } from '../home/plan-limits';
import { ProgressRing } from '../progress-ring';
import { Text } from '../text';

/** Share of the window from which the ring turns amber. */
const HIGH_SHARE = 0.8;

/**
 * How full the conversation's context window is (the desktop's
 * `ContextUsageIndicator`): a ring in the composer's toolbar that opens a
 * sheet with what fills the window and the agent's plan limits. It reads only
 * the runtime's context usage, so other events leave it alone.
 */
export function ContextMeter({ session, backendId, provider, agentName, models, modelId, onCompact, onOpenChange }: {
  session: ChatSession;
  backendId: string;
  provider: string;
  agentName: string;
  models: readonly ProviderModelDescriptor[];
  modelId: string | undefined;
  /** Compacts the context; absent where the agent cannot or not now. */
  onCompact?: () => void;
  /** Reports when the context sheet opens or closes so the composer stays open. */
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useT();
  const usage = useStore(session.state, (state) => state.runtime?.contextUsage ?? null);
  const [open, setOpen] = useState(false);
  const setSheetOpen = (next: boolean) => {
    if (next) Keyboard.dismiss();
    setOpen(next);
    onOpenChange?.(next);
  };
  const quota = useProviderQuota(backendId, provider, open);
  const contextWindow = contextWindowOf(usage, models, usage?.model ?? modelId);
  const used = usage?.usedTokens ?? 0;
  const share = contextShare(used, contextWindow);
  const percent = share === null ? null : share * 100;
  const segments = usage ? contextSegments(usage) : [];
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={percent === null ? t('chat.contextPending') : t('chat.contextUsed', { percent: percent.toFixed(1) })}
        onPress={() => setSheetOpen(true)}
        hitSlop={6}
        className="size-9 items-center justify-center rounded-full active:bg-surface"
      >
        <ProgressRing value={share ?? 0} size={18} tone={share !== null && share >= HIGH_SHARE ? 'warning' : 'primary'} />
      </Pressable>
      <BottomSheet isOpen={open} onOpenChange={setSheetOpen} className="gap-4">
        <BottomSheetTitle>{agentName}</BottomSheetTitle>
        <View className="gap-2">
          <View className="flex-row items-center justify-between gap-2">
            <Text size="sm" className="font-medium">{t('chat.contextTitle')}</Text>
            {contextWindow ? <Text size="sm" className="text-muted">{`${formatTokens(used)} / ${formatTokens(contextWindow)}`}</Text> : null}
          </View>
          {contextWindow && percent !== null ? (
            <>
              <View className="h-1.5 overflow-hidden rounded-full bg-surface">
                <View className={share !== null && share >= HIGH_SHARE ? 'h-full bg-warning' : 'h-full bg-primary'} style={{ width: `${percent}%` }} />
              </View>
              {segments.map((segment) => (
                <View key={segment.label} className="flex-row items-center justify-between gap-2">
                  <Text size="xs" className="text-muted">{t(segment.label)}</Text>
                  <Text size="xs" className="text-muted">
                    {segment.listed ? formatTokens(segment.tokens) : `${formatTokens(segment.tokens)} · ${((segment.tokens / contextWindow) * 100).toFixed(1)}%`}
                  </Text>
                </View>
              ))}
              <View className="flex-row items-center justify-between gap-2">
                <Text size="xs" className="text-muted">{t('usage.quotaContextFree')}</Text>
                <Text size="xs" className="text-muted">{formatTokens(Math.max(0, contextWindow - used))}</Text>
              </View>
            </>
          ) : (
            <Text size="sm" className="text-muted">{t('chat.contextWaiting')}</Text>
          )}
          {onCompact ? (
            <Button size="sm" variant="secondary" className="self-start" onPress={() => { setSheetOpen(false); onCompact(); }}>{t('chat.compactTitle')}</Button>
          ) : null}
        </View>
        <View className="gap-2">
          <Text size="sm" className="font-medium">{t('usage.quotaPlanLimits')}</Text>
          <ProviderLimits quota={quota} />
        </View>
      </BottomSheet>
    </>
  );
}
