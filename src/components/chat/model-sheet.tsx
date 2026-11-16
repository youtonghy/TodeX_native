import type { ProviderModelDescriptor } from '@todex/protocol/v2';
import { normalizeReasoningEffort } from '@todex/protocol/todex';
import { useEffect, useMemo, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../../i18n';
import { displayedEffort, effortLabel, familyLabel, groupModels, modelFamily, type ModelChoice } from '../../session/models';
import { Overlay } from '../beui/beui/primitives/overlay';
import { ModelPicker, type ModelOption, type ModelPickerCopy } from '../beui/premium/blocks/model-picker';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { useThemeColors } from '../use-theme-colors';

/** Effort → its colour on the model trigger and the slider fill (the desktop's `--effort-color`). */
const EFFORT_COLORS: Record<string, { text: string; bg: string }> = {
  none: { text: 'text-effort-none', bg: 'bg-effort-none' },
  minimal: { text: 'text-effort-minimal', bg: 'bg-effort-minimal' },
  low: { text: 'text-effort-low', bg: 'bg-effort-low' },
  medium: { text: 'text-primary', bg: 'bg-primary' },
  high: { text: 'text-effort-high', bg: 'bg-effort-high' },
  xhigh: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  max: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  ultra: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  ultracode: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
};

export function effortColors(effort: string | null | undefined): { text: string; bg: string } {
  return EFFORT_COLORS[normalizeReasoningEffort(effort) ?? ''] ?? EFFORT_COLORS.medium;
}

/** The sheet's closing slide (beUI's picker sheet eases out in about 320 ms). */
const CLOSE_MS = 400;

/**
 * Model and reasoning effort for the next prompt, on beUI Pro's model picker
 * (the desktop's `ModelReasoningCard` in a sheet): the first page lists one
 * model per family with the effort row, "More models" every model grouped by
 * family, and the effort page the chosen model's own efforts. It opens in its
 * own window, above the chat and native sheets.
 */
export function ModelSheet({ isOpen, onOpenChange, models, choice, onChange, provider }: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  models: ProviderModelDescriptor[];
  choice: ModelChoice;
  onChange: (choice: ModelChoice) => void;
  /** The agent, whose mark the rows show. */
  provider?: string;
}) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const [foreground] = useThemeColors(['foreground']);
  // Mounted while open and through the sheet's closing slide.
  const [present, setPresent] = useState(isOpen);
  if (isOpen && !present) setPresent(true);
  useEffect(() => {
    if (isOpen) return;
    // The overlay would otherwise keep taking touches after the sheet slid away.
    const timer = setTimeout(() => setPresent(false), CLOSE_MS);
    return () => clearTimeout(timer);
  }, [isOpen]);
  const options = useMemo(() => models.map((model): ModelOption => {
    const efforts = model.supportedReasoningEfforts.map((value) => ({ value, label: effortLabel(value), description: '' }));
    return {
      id: model.id,
      name: model.displayName || model.id,
      description: model.description,
      provider: modelFamily(model) ?? 'other',
      reasoning: efforts.length > 0,
      efforts,
      recommendedEffort: model.defaultReasoningEffort,
      badge: model.isDefault ? t('chat.modelDefault') : undefined,
      logo: provider ? <ProviderIcon provider={provider} color={foreground} size={18} /> : undefined,
    };
  }), [models, provider, foreground, t]);
  const { families, ungrouped } = useMemo(() => groupModels(models), [models]);
  const providers = useMemo(() => [
    ...families.map(({ family }) => ({ id: family, name: familyLabel(family) })),
    ...(ungrouped.length ? [{ id: 'other', name: t('chat.moreModels') }] : []),
  ], [families, ungrouped, t]);
  // The first page: models outside any family, then each family's first (its latest).
  const featured = useMemo(() => [...ungrouped.map((model) => model.id), ...families.map(({ models: list }) => list[0]?.id ?? '')].filter(Boolean), [families, ungrouped]);
  const selected = models.find((model) => model.id === choice.model);
  const value = { model: choice.model, effort: displayedEffort(selected, choice) ?? '' };
  const copy = useMemo<ModelPickerCopy>(() => ({
    title: t('chat.modelPopover'),
    effortTitle: t('chat.effortTitle'),
    moreTitle: t('chat.moreModels'),
    close: t('common.close'),
    back: t('common.back'),
    search: t('chat.searchModels'),
    clear: t('sidebar.clearSearch'),
    noResults: t('chat.noModelMatch', { query: '{query}' }),
    effort: t('chat.effortTitle'),
    recommended: t('chat.recommendedEffort'),
    noEffort: t('chat.effortUnsupported'),
    more: t('chat.moreModels'),
  }), [t]);
  if (!present) return null;
  return (
    <Overlay visible onRequestClose={() => onOpenChange(false)}>
      <ModelPicker
        open={isOpen}
        onClose={() => onOpenChange(false)}
        models={options}
        providers={providers}
        featured={featured}
        value={value}
        onChange={(next) => {
          const model = models.find((item) => item.id === next.model);
          // A model that lacks the chosen effort takes its own default, as the desktop's picker does.
          const reasoningEffort = model && !model.supportedReasoningEfforts.includes(next.effort) ? model.defaultReasoningEffort ?? '' : next.effort;
          onChange({ model: next.model, reasoningEffort });
        }}
        copy={copy}
        topInset={insets.top}
        bottomInset={insets.bottom}
      />
    </Overlay>
  );
}
