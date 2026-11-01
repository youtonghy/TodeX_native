import type { ProviderModelDescriptor } from '@todex/protocol/v2';
import { normalizeReasoningEffort } from '@todex/protocol/todex';
import { BottomSheet, Description, PressableFeedback, SearchField, Slider, Typography, useBottomSheetAwareHandlers, useSlider } from 'heroui-native';
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useT } from '../../i18n';
import { displayedEffort, effortLabel, familyLabel, groupModels, modelFamily, type ModelChoice } from '../../session/models';
import { Icon } from '../icon';

/** Effort → its colour on the model trigger and the slider fill (the desktop's `--effort-color`). */
const EFFORT_COLORS: Record<string, { text: string; bg: string }> = {
  none: { text: 'text-effort-none', bg: 'bg-effort-none' },
  minimal: { text: 'text-effort-minimal', bg: 'bg-effort-minimal' },
  low: { text: 'text-effort-low', bg: 'bg-effort-low' },
  medium: { text: 'text-accent', bg: 'bg-accent' },
  high: { text: 'text-effort-high', bg: 'bg-effort-high' },
  xhigh: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  max: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  ultra: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  ultracode: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
};

export function effortColors(effort: string | null | undefined): { text: string; bg: string } {
  return EFFORT_COLORS[normalizeReasoningEffort(effort) ?? ''] ?? EFFORT_COLORS.medium;
}

/**
 * Model and reasoning effort for the next prompt, after the desktop's
 * `ModelReasoningCard`: the model name and coloured effort open the model
 * picker (families on the left, their versions on the right), and a stepped
 * slider sets the effort.
 */
export function ModelSheet({ isOpen, onOpenChange, models, choice, onChange }: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  models: ProviderModelDescriptor[];
  choice: ModelChoice;
  onChange: (choice: ModelChoice) => void;
}) {
  const [picking, setPicking] = useState(false);
  const selected = models.find((model) => model.id === choice.model);
  const effort = displayedEffort(selected, choice);
  const pick = (model: ProviderModelDescriptor) => {
    onChange({
      model: model.id,
      reasoningEffort: model.supportedReasoningEfforts.includes(choice.reasoningEffort) ? choice.reasoningEffort : model.defaultReasoningEffort ?? '',
    });
    setPicking(false);
  };
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) setPicking(false);
        onOpenChange(open);
      }}
    >
      <BottomSheet.Portal>
        <BottomSheet.Overlay />
        {/* Content panning is off so the slider and the picker panes get the drags; the handle still drags the sheet. */}
        <BottomSheet.Content enableContentPanningGesture={false} keyboardBehavior="interactive">
          <View className="gap-3 pb-6">
            <ModelTrigger
              name={selected?.displayName || choice.model}
              effort={effort}
              open={picking}
              onPress={() => setPicking((open) => !open)}
            />
            {picking ? <ModelPicker models={models} current={choice.model} onPick={pick} /> : null}
            <EffortSlider
              efforts={selected?.supportedReasoningEfforts ?? []}
              effort={effort}
              onChange={(reasoningEffort) => onChange({ ...choice, reasoningEffort })}
            />
          </View>
        </BottomSheet.Content>
      </BottomSheet.Portal>
    </BottomSheet>
  );
}

function ModelTrigger({ name, effort, open, onPress }: { name: string; effort: string | null; open: boolean; onPress: () => void }) {
  const t = useT();
  const label = effort ? effortLabel(effort) : null;
  return (
    <View className="items-center">
      <PressableFeedback
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={t('chat.selectModel')}
        accessibilityState={{ expanded: open }}
        className="max-w-full flex-row items-center gap-1 rounded-2xl bg-default py-1.5 pl-3 pr-2"
      >
        <PressableFeedback.Highlight />
        <View className="min-w-0 shrink flex-row items-baseline gap-1.5">
          <Typography.Paragraph numberOfLines={1} className="shrink text-lg font-semibold text-foreground">{name}</Typography.Paragraph>
          {label ? (
            <Animated.View key={label} entering={FadeIn.duration(250)}>
              <Typography.Paragraph className={`text-lg font-semibold ${effortColors(effort).text}`}>{label}</Typography.Paragraph>
            </Animated.View>
          ) : null}
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} className="text-muted" />
      </PressableFeedback>
    </View>
  );
}

/** A model or family row with the radio dot of the chosen entry (the desktop's `ModelMenuItem`). */
function PickerRow({ selected, highlighted, trailing, onPress, children }: {
  selected: boolean;
  highlighted?: boolean;
  trailing?: ReactNode;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <PressableFeedback
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className={`min-h-11 flex-row items-center gap-2 rounded-xl px-2.5 py-2 ${highlighted || selected ? 'bg-default' : ''}`}
    >
      <PressableFeedback.Highlight />
      <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">{children}</View>
      <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} size={20} className={selected ? 'text-accent' : 'text-muted'} />
      {trailing}
    </PressableFeedback>
  );
}

function ModelPicker({ models, current, onPick }: {
  models: readonly ProviderModelDescriptor[];
  current: string;
  onPick: (model: ProviderModelDescriptor) => void;
}) {
  const t = useT();
  const { onFocus, onBlur } = useBottomSheetAwareHandlers();
  const [query, setQuery] = useState('');
  const { ungrouped, families } = groupModels(models);
  const currentFamily = modelFamily(models.find((model) => model.id === current));
  const [activeFamily, setActiveFamily] = useState(currentFamily ?? families[0]?.family ?? null);
  const active = families.find((group) => group.family === activeFamily) ?? families[0];

  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? models.filter((model) => [model.id, model.displayName].some((text) => text.toLowerCase().includes(needle)))
    : null;
  const flat = filtered ?? (families.length ? null : models);
  const row = (model: ProviderModelDescriptor) => (
    <PickerRow key={model.id} selected={model.id === current} onPress={() => onPick(model)}>
      <Typography.Paragraph numberOfLines={1} className="shrink">{model.displayName || model.id}</Typography.Paragraph>
    </PickerRow>
  );

  return (
    <View className="gap-2 rounded-3xl border border-border p-2">
      <SearchField value={query} onChange={setQuery}>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input placeholder={t('chat.searchModels')} onFocus={onFocus} onBlur={onBlur} />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>
      {/* Fixed height so switching families does not resize the sheet; the panes scroll instead. */}
      <View className="h-64">
        {flat ? (
          flat.length ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-0.5">{flat.map(row)}</ScrollView>
          ) : (
            <Description className="py-6 text-center">{t('chat.noMatchingModels')}</Description>
          )
        ) : (
          <View className="flex-1 flex-row">
            <ScrollView className="mr-1 w-36 grow-0 border-r border-border pr-1" contentContainerClassName="gap-0.5">
              {ungrouped.map(row)}
              {families.map((group) => (
                <PickerRow
                  key={group.family}
                  selected={group.family === currentFamily}
                  highlighted={group.family === active?.family}
                  onPress={() => setActiveFamily(group.family)}
                  trailing={<Icon name="chevron-forward" size={14} className="text-muted" />}
                >
                  <Typography.Paragraph numberOfLines={1} className="shrink">{familyLabel(group.family)}</Typography.Paragraph>
                </PickerRow>
              ))}
            </ScrollView>
            {active ? (
              <ScrollView key={active.family} className="flex-1" contentContainerClassName="gap-0.5">
                {active.models.map((model) => (
                  <PickerRow key={model.id} selected={model.id === current} onPress={() => onPick(model)}>
                    {/* The family's own id is its "latest" alias; its description names the version. */}
                    {model.id === active.family ? (
                      <>
                        <Typography.Paragraph className="font-semibold">{t('chat.modelLatest')}</Typography.Paragraph>
                        {model.description ? <Typography.Paragraph type="body-sm" color="muted" numberOfLines={1} className="shrink">{model.description}</Typography.Paragraph> : null}
                      </>
                    ) : (
                      <Typography.Paragraph numberOfLines={1} className="shrink">{model.displayName || model.id}</Typography.Paragraph>
                    )}
                  </PickerRow>
                ))}
              </ScrollView>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

/** Stepped effort slider after the desktop's (BoardUI EffortSlider): the fill takes the effort's colour, ticks mark the stops. */
function EffortSlider({ efforts, effort, onChange }: { efforts: readonly string[]; effort: string | null; onChange: (effort: string) => void }) {
  const t = useT();
  if (!efforts.length) return <Description className="py-1.5 text-center">{t('chat.effortUnsupported')}</Description>;
  // A single stop has nothing to slide between; the trigger already shows it.
  if (efforts.length < 2) return null;
  const index = Math.max(0, efforts.indexOf(effort ?? ''));
  return (
    <Slider
      value={index}
      minValue={0}
      maxValue={efforts.length - 1}
      step={1}
      accessibilityLabel={t('chat.modelPopover')}
      onChange={(value) => {
        const next = efforts[typeof value === 'number' ? value : value[0] ?? index];
        if (next && next !== effort) onChange(next);
      }}
    >
      <Slider.Track className="h-8 rounded-lg bg-default" hitSlop={12}>
        <Slider.Fill className={`rounded-lg ${effortColors(efforts[index]).bg}`} />
        <EffortTicks count={efforts.length} current={index} />
        <Slider.Thumb
          classNames={{
            thumbContainer: 'h-8 w-6 rounded-lg bg-transparent p-0',
            thumbKnob: 'rounded-lg border border-border bg-background',
          }}
        />
      </Slider.Track>
    </Slider>
  );
}

/** Tick marks on the stops: white under the fill, faded past the thumb. */
function EffortTicks({ count, current }: { count: number; current: number }) {
  const { trackSize, thumbSize } = useSlider();
  if (!trackSize || !thumbSize) return null;
  return (
    <View pointerEvents="none" className="absolute inset-0">
      {Array.from({ length: count }, (_, index) => (
        <View
          key={index}
          className={`absolute top-[9px] h-3.5 w-[3px] rounded-sm ${index < current ? 'bg-white/60' : 'bg-muted'} ${index > current ? 'opacity-30' : ''}`}
          style={{ left: thumbSize / 2 + ((trackSize - thumbSize) * index) / (count - 1) - 1.5 }}
        />
      ))}
    </View>
  );
}
