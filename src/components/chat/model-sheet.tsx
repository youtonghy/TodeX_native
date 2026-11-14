import type { ProviderModelDescriptor } from '@todex/protocol/v2';
import { normalizeReasoningEffort } from '@todex/protocol/todex';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useT } from '../../i18n';
import { displayedEffort, effortLabel, familyLabel, groupModels, modelFamily, type ModelChoice } from '../../session/models';
import { Icon } from '../icon';
import { BottomSheet, BottomSheetTextInput } from '../ui/bottomsheet';
import { Slider, SliderFilledTrack, SliderThumb, SliderTrack } from '../ui/slider';
import { Text } from '../ui/text';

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
      // Content panning is off so the slider and the picker panes get the drags; the handle still drags the sheet.
      enableContentPanningGesture={false}
      keyboardBehavior="interactive"
    >
      <View className="gap-3 pb-2">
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
    </BottomSheet>
  );
}

function ModelTrigger({ name, effort, open, onPress }: { name: string; effort: string | null; open: boolean; onPress: () => void }) {
  const t = useT();
  const label = effort ? effortLabel(effort) : null;
  return (
    <View className="items-center">
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={t('chat.selectModel')}
        accessibilityState={{ expanded: open }}
        className="max-w-full flex-row items-center gap-1 rounded-2xl bg-background-secondary-default py-1.5 pl-3 pr-2 active:opacity-70"
      >
        <View className="min-w-0 shrink flex-row items-baseline gap-1.5">
          <Text variant="title-3" weight="semibold" numberOfLines={1} className="shrink text-text-primary">{name}</Text>
          {label ? (
            <Animated.View key={label} entering={FadeIn.duration(250)}>
              <Text variant="title-3" weight="semibold" className={effortColors(effort).text}>{label}</Text>
            </Animated.View>
          ) : null}
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} className="text-text-secondary" />
      </Pressable>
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
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className={`min-h-11 flex-row items-center gap-2 rounded-xl px-2.5 py-2 active:bg-background-primary-hover ${highlighted || selected ? 'bg-background-primary-hover' : ''}`}
    >
      <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">{children}</View>
      <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} size={20} className={selected ? 'text-accent-600' : 'text-text-tertiary'} />
      {trailing}
    </Pressable>
  );
}

function ModelPicker({ models, current, onPick }: {
  models: readonly ProviderModelDescriptor[];
  current: string;
  onPick: (model: ProviderModelDescriptor) => void;
}) {
  const t = useT();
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
      <Text numberOfLines={1} className="shrink">{model.displayName || model.id}</Text>
    </PickerRow>
  );

  return (
    <View className="gap-2 rounded-2-5xl border border-separator-border bg-background-secondary-default p-2">
      {/* The sheet's own input, so the sheet moves above the keyboard while it is focused. */}
      <View className="justify-center">
        <BottomSheetTextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('chat.searchModels')}
          accessibilityLabel={t('chat.searchModels')}
          autoCapitalize="none"
          autoCorrect={false}
          className="rounded-lg pl-8 pr-8"
        />
        <Icon name="search" size={16} className="absolute left-2.5 text-text-tertiary" pointerEvents="none" />
        {query ? (
          <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel={t('sidebar.clearSearch')} hitSlop={8} className="absolute right-2.5">
            <Icon name="close-circle" size={16} className="text-text-tertiary" />
          </Pressable>
        ) : null}
      </View>
      {/* Fixed height so switching families does not resize the sheet; the panes scroll instead. */}
      <View className="h-64">
        {flat ? (
          flat.length ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-0.5">{flat.map(row)}</ScrollView>
          ) : (
            <Text variant="body-2" tone="secondary" className="py-6 text-center">{t('chat.noMatchingModels')}</Text>
          )
        ) : (
          <View className="flex-1 flex-row">
            <ScrollView className="mr-1 w-36 grow-0 border-r border-separator-border pr-1" contentContainerClassName="gap-0.5">
              {ungrouped.map(row)}
              {families.map((group) => (
                <PickerRow
                  key={group.family}
                  selected={group.family === currentFamily}
                  highlighted={group.family === active?.family}
                  onPress={() => setActiveFamily(group.family)}
                  trailing={<Icon name="chevron-forward" size={14} className="text-muted-foreground" />}
                >
                  <Text numberOfLines={1} className="shrink">{familyLabel(group.family)}</Text>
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
                        <Text className="font-semibold">{t('chat.modelLatest')}</Text>
                        {model.description ? <Text size="sm" numberOfLines={1} className="shrink text-muted-foreground">{model.description}</Text> : null}
                      </>
                    ) : (
                      <Text numberOfLines={1} className="shrink">{model.displayName || model.id}</Text>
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

/**
 * Stepped effort slider after the desktop's (`EffortSlider`), on BoardUI's
 * native `Slider`: the fill takes the effort's colour, dots mark the stops.
 */
function EffortSlider({ efforts, effort, onChange }: { efforts: readonly string[]; effort: string | null; onChange: (effort: string) => void }) {
  const t = useT();
  const [width, setWidth] = useState(0);
  if (!efforts.length) return <Text variant="body-2" tone="secondary" className="py-1.5 text-center">{t('chat.effortUnsupported')}</Text>;
  // A single stop has nothing to slide between; the trigger already shows it.
  if (efforts.length < 2) return null;
  const index = Math.max(0, efforts.indexOf(effort ?? ''));
  return (
    <View className="h-8 justify-center px-2.5" onLayout={(event) => setWidth(event.nativeEvent.layout.width - 20)}>
      <Slider
        value={index}
        minValue={0}
        maxValue={efforts.length - 1}
        step={1}
        accessibilityLabel={t('chat.modelPopover')}
        onChange={(value) => {
          const next = efforts[Math.round(value)];
          if (next && next !== effort) onChange(next);
        }}
      >
        <SliderTrack className="h-2 bg-background-tertiary-default">
          <SliderFilledTrack className={effortColors(efforts[index]).bg} />
        </SliderTrack>
        {/* Stops: filled up to the thumb, faded past it. */}
        <View pointerEvents="none" className="absolute inset-x-0 h-2">
          {width
            ? efforts.map((stop, stopIndex) => (
              <View
                key={stop}
                className={`absolute top-0.5 size-1 rounded-full ${stopIndex <= index ? 'bg-white/70' : 'bg-muted-foreground/40'}`}
                style={{ left: (width * stopIndex) / (efforts.length - 1) - 2 }}
              />
            ))
            : null}
        </View>
        <SliderThumb className="size-6 border-border-button-default bg-background-primary-default shadow-sm" />
      </Slider>
    </View>
  );
}
