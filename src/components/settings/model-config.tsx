import type { ManagedProviderAgent } from '@todex/protocol/v2';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import { Input } from '@todex/beui/beui/components/input';
import { Switch } from '@todex/beui/beui/components/switch';
import { useT } from '../../i18n';
import {
  CODEX_REASONING_EFFORTS,
  COST_FIELDS,
  defaultEfforts,
  editsModelCost,
  editsModelEfforts,
  emptyModelEntry,
  modelIdsFromText,
  thinkingLevelsFor,
  validateModelEntry,
  type ModelCostForm,
  type ModelFormEntry,
} from '../../session/agentProviders';
import { BottomSheet, BottomSheetScrollView, BottomSheetTextInput, BottomSheetTitle } from '../bottom-sheet';
import { Field } from '../field';
import { Icon, iconSource } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { Text } from '../text';

/*
 * The per-model configuration of an additive agent's provider (Pi, omp,
 * OpenCode, DeepSeek Harness custom routes), ported from the desktop's
 * `ModelConfigList` and its fields in `screens/AgentProvidersPanel.tsx`: on
 * the phone each model is a row whose sheet edits its display name, limits,
 * input types, prices and thinking levels, the fields the desktop shows for
 * the agent.
 */

/// Common context-window sizes offered as quick fills (the desktop's
/// `CONTEXT_PRESETS`): binary sizes for the 128K/512K/1M classes, decimal for
/// GPT-5's 272K input window. The field still takes any number.
const CONTEXT_PRESETS = [
  { id: '131072', label: '128K' },
  { id: '272000', label: '272K' },
  { id: '524288', label: '512K' },
  { id: '1048576', label: '1M' },
] as const;

const COST_LABELS = {
  input: 'ap.costInput',
  output: 'ap.costOutput',
  cacheRead: 'ap.costCacheRead',
  cacheWrite: 'ap.costCacheWrite',
} as const satisfies Record<keyof ModelCostForm, string>;

/** A pill that is on or off (a thinking level, a preset, an effort). */
function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      className={`rounded-full border px-2.5 py-1 ${selected ? 'border-primary bg-primary' : 'border-border bg-surface active:bg-border'}`}
    >
      <Text size="xs" numberOfLines={1} className={selected ? 'text-on-primary' : 'text-foreground'}>{label}</Text>
    </Pressable>
  );
}

/** Context-window presets under a context field; the one matching the value shows selected. */
function ContextPresets({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <View className="flex-row flex-wrap gap-1.5">
      {CONTEXT_PRESETS.map((preset) => (
        <Chip key={preset.id} label={preset.label} selected={value.trim() === preset.id} onPress={() => onChange(preset.id)} />
      ))}
    </View>
  );
}

/** Codex's context window (the desktop's `ContextWindowField`): a number with the presets as quick fills. */
export function ContextWindowField({ value, onChange, error }: { value: string; onChange: (value: string) => void; error?: boolean }) {
  const t = useT();
  return (
    <Field label={t('ap.contextWindow')}>
      <Input value={value} onChangeText={onChange} error={error} accessibilityLabel={t('ap.contextWindow')} keyboardType="number-pad" inputMode="numeric" />
      <ContextPresets value={value} onChange={onChange} />
    </Field>
  );
}

/**
 * Codex's reasoning effort as one choice among `CODEX_REASONING_EFFORTS` (the
 * desktop's `ReasoningEffortPicker`); "Default" leaves it to Codex, and a
 * stored value outside the list shows as an extra choice so it is not lost.
 */
export function ReasoningEffortPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  const current = value.trim();
  const levels: string[] = [...CODEX_REASONING_EFFORTS];
  if (current && !levels.includes(current)) levels.push(current);
  return (
    <Field label={t('ap.reasoningEffort')} hint={t('ap.effortDefaultHint')}>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('ap.reasoningEffort')} className="flex-row flex-wrap gap-1.5">
        <Chip label={t('ap.effortDefault')} selected={current === ''} onPress={() => onChange('')} />
        {levels.map((level) => <Chip key={level} label={level} selected={current === level} onPress={() => onChange(level)} />)}
      </View>
    </Field>
  );
}

/**
 * The provider's models as rows (name, id and a summary of what is set),
 * each opening its sheet, with a field adding ids by hand. `stored` maps a
 * model id to its saved entry, which can complete OpenCode's limit pair.
 */
export function ModelConfigList({ agent, models, stored, onChange }: {
  agent: ManagedProviderAgent;
  models: ModelFormEntry[];
  stored: Record<string, unknown>;
  onChange: (models: ModelFormEntry[]) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const open = models.find((model) => model.id === openId);

  const commitDraft = () => {
    const ids = models.map((model) => model.id);
    const additions = [...new Set(modelIdsFromText(draft))].filter((id) => !ids.includes(id));
    if (additions.length) onChange([...models, ...additions.map(emptyModelEntry)]);
    setDraft('');
  };
  const update = (id: string, patch: Partial<ModelFormEntry>) =>
    onChange(models.map((model) => (model.id === id ? { ...model, ...patch } : model)));
  const remove = (id: string) => onChange(models.filter((model) => model.id !== id));

  return (
    <Field label={t('ap.models')} hint={t('settingsPage.modelRowsHint')}>
      {models.length ? (
        <ListGroup>
          {models.map((model) => {
            const invalid = validateModelEntry(agent, model, stored[model.id]);
            const summary = [
              model.name ? model.id : '',
              model.contextWindow.trim() ? `${model.contextWindow.trim()} ctx` : '',
              model.imageInput ? t('ap.inputImage') : '',
              model.reasoning ? model.efforts.join('/') : '',
            ].filter(Boolean).join(' · ');
            return (
              <ListGroupItem
                key={model.id}
                title={model.name || model.id}
                truncate
                description={invalid ? <Text size="sm" className="text-destructive">{t(invalid)}</Text> : summary || undefined}
                onPress={() => setOpenId(model.id)}
                accessibilityLabel={model.name || model.id}
                suffix={(
                  <View className="flex-row items-center gap-1">
                    <Button size="icon" variant="ghost" accessibilityLabel={t('ap.removeModel')} onPress={() => remove(model.id)} icon={<Icon name="trash-outline" size={16} className="text-muted" />} />
                    <Icon name="chevron-forward" size={16} className="text-muted" />
                  </View>
                )}
              />
            );
          })}
        </ListGroup>
      ) : null}
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <Input
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={commitDraft}
            submitBehavior="submit"
            returnKeyType="done"
            placeholder={t('ap.addModelPlaceholder')}
            accessibilityLabel={t('ap.addModelPlaceholder')}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>
        <Button size="icon" variant="secondary" disabled={!draft.trim()} accessibilityLabel={t('ap.addModel')} onPress={commitDraft} icon={iconSource('add')} />
      </View>
      {open ? (
        <ModelSheet
          agent={agent}
          model={open}
          existing={stored[open.id]}
          onChange={(patch) => update(open.id, patch)}
          onRemove={() => {
            setOpenId(null);
            remove(open.id);
          }}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </Field>
  );
}

/** A labelled sheet input; numbers bring up the matching keypad. */
function SheetField({ label, value, onChange, keyboard }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  keyboard?: 'integer' | 'decimal';
}) {
  return (
    <Field label={label}>
      <BottomSheetTextInput
        value={value}
        onChangeText={onChange}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={keyboard === 'integer' ? 'number-pad' : keyboard === 'decimal' ? 'decimal-pad' : 'default'}
      />
    </Field>
  );
}

/** One model's fields, edited in place (the desktop's expanded `ModelConfigList` row). */
function ModelSheet({ agent, model, existing, onChange, onRemove, onClose }: {
  agent: ManagedProviderAgent;
  model: ModelFormEntry;
  existing: unknown;
  onChange: (patch: Partial<ModelFormEntry>) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const invalid = validateModelEntry(agent, model, existing);
  const levels = thinkingLevelsFor(agent);
  return (
    <BottomSheet isOpen onOpenChange={(next) => { if (!next) onClose(); }} snapPoints={['90%']} enableDynamicSizing={false} keyboardBehavior="extend" className="flex-1">
      <View className="gap-0.5 pb-1">
        <BottomSheetTitle numberOfLines={1}>{model.name || model.id}</BottomSheetTitle>
        {model.name ? <Text size="sm" numberOfLines={1} className="text-muted">{model.id}</Text> : null}
      </View>
      <BottomSheetScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 16, paddingTop: 4, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <SheetField label={t('ap.displayName')} value={model.name} onChange={(name) => onChange({ name })} />
        <View className="gap-2">
          <SheetField label={t('ap.contextWindow')} value={model.contextWindow} onChange={(contextWindow) => onChange({ contextWindow })} keyboard="integer" />
          <ContextPresets value={model.contextWindow} onChange={(contextWindow) => onChange({ contextWindow })} />
        </View>
        <SheetField label={t('ap.maxTokens')} value={model.maxTokens} onChange={(maxTokens) => onChange({ maxTokens })} keyboard="integer" />

        {/* Text is always on; image is the declaration that matters, and an undeclared list leaves the CLI's catalog in charge. */}
        <Field label={t('ap.inputTypes')} hint={model.imageInput === null ? t('ap.inputUndeclared') : t('ap.inputHint')}>
          <View className="flex-row flex-wrap items-center gap-4 px-1">
            <Checkbox checked disabled label={t('ap.inputText')} />
            <Checkbox checked={model.imageInput === true} onCheckedChange={(imageInput) => onChange({ imageInput })} label={t('ap.inputImage')} />
          </View>
        </Field>

        {editsModelCost(agent) ? (
          <View className="gap-2">
            <Text size="sm" className="px-1 font-medium">{t('ap.cost')}</Text>
            <View className="flex-row flex-wrap gap-3">
              {COST_FIELDS.map((field) => (
                <View key={field} className="min-w-36 flex-1 basis-36">
                  <SheetField
                    label={t(COST_LABELS[field])}
                    value={model.cost[field]}
                    onChange={(text) => onChange({ cost: { ...model.cost, [field]: text } })}
                    keyboard="decimal"
                  />
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <Switch
          checked={model.reasoning}
          label={t('ap.reasoning')}
          onCheckedChange={(reasoning) => onChange({
            reasoning,
            efforts: reasoning && !model.efforts.length ? defaultEfforts(agent) : model.efforts,
          })}
        />
        {model.reasoning && editsModelEfforts(agent) ? (
          <Field label={t('ap.efforts')}>
            <View className="flex-row flex-wrap gap-1.5">
              {levels.map((level) => {
                const enabled = model.efforts.includes(level);
                return (
                  <Chip
                    key={level}
                    label={level}
                    selected={enabled}
                    onPress={() => onChange({ efforts: enabled ? model.efforts.filter((item) => item !== level) : [...model.efforts, level] })}
                  />
                );
              })}
            </View>
          </Field>
        ) : null}

        {invalid ? <Text size="sm" accessibilityLiveRegion="polite" className="px-1 text-destructive">{t(invalid)}</Text> : null}
        <View className="flex-row gap-2">
          <Button className="flex-1" onPress={onClose}>{t('common.done')}</Button>
          <Button variant="destructive" onPress={onRemove} startIcon={iconSource('trash-outline')}>{t('ap.removeModel')}</Button>
        </View>
      </BottomSheetScrollView>
    </BottomSheet>
  );
}
