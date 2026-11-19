import type { ConversationContextUsage } from '@todex/protocol/mobileParity';
import type { ProviderModelDescriptor } from '@todex/protocol/v2';
import type { MessageKey } from '../i18n';

// Ported from the desktop's ChatPanel `ContextUsageIndicator`: how full the
// conversation's context window is, and what fills it.

/** The window: as the agent reported it, else the model's (an id may carry a `provider/` prefix). */
export function contextWindowOf(usage: ConversationContextUsage | null | undefined, models: readonly Pick<ProviderModelDescriptor, 'id' | 'contextWindow'>[], modelId: string | undefined): number | undefined {
  if (usage?.contextWindow) return usage.contextWindow;
  if (!modelId) return undefined;
  return models.find((model) => model.id === modelId || model.id.endsWith(`/${modelId}`))?.contextWindow;
}

/** Share of the window used, 0–1; null until a window is known. */
export function contextShare(usedTokens: number, contextWindow: number | undefined): number | null {
  return contextWindow ? Math.min(1, Math.max(0, usedTokens / contextWindow)) : null;
}

/** One bucket of the window; `listed` counters are shown without a share. */
export type ContextSegment = { label: MessageKey; tokens: number; listed?: boolean };

/**
 * The window split into its buckets when they add up to the used total
 * (Anthropic counts cache beside input, other providers fold cached input
 * into it); otherwise the used total, then the counters without a share.
 */
export function contextSegments(usage: Pick<ConversationContextUsage, 'usedTokens' | 'inputTokens' | 'outputTokens' | 'cachedInputTokens' | 'cacheWriteTokens'>): ContextSegment[] {
  const { usedTokens, inputTokens, outputTokens, cachedInputTokens, cacheWriteTokens } = usage;
  const cached = cachedInputTokens + cacheWriteTokens;
  const freshInput = inputTokens + outputTokens + cached === usedTokens ? inputTokens
    : inputTokens >= cached && inputTokens + outputTokens === usedTokens ? inputTokens - cached : null;
  if (freshInput === null) {
    return [
      { label: 'usage.quotaContextUsed', tokens: usedTokens },
      { label: 'usage.inputLabel', tokens: inputTokens, listed: true },
      { label: 'usage.outputLabel', tokens: outputTokens, listed: true },
      { label: 'usage.cacheReadLabel', tokens: cachedInputTokens, listed: true },
      { label: 'usage.cacheWriteLabel', tokens: cacheWriteTokens, listed: true },
    ];
  }
  return [
    { label: 'usage.cacheReadLabel', tokens: cachedInputTokens },
    { label: 'usage.cacheWriteLabel', tokens: cacheWriteTokens },
    { label: 'usage.inputLabel', tokens: freshInput },
    { label: 'usage.outputLabel', tokens: outputTokens },
  ];
}
