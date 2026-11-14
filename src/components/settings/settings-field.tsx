import { createContext, useContext, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { fieldId, optionId, type FieldSpec, type OptionValue } from '../../session/cliSettings';
import {
  duplicatePatterns,
  limitMode,
  limitValue,
  modelChoices,
  modelKey,
  modelValue,
  moveRule,
  newRuleKey,
  ruleAction,
  ruleReason,
  ruleRows,
  rulesMatch,
  rulesValue,
  secretChange,
  secretView,
  withRuleAction,
  type LimitMode,
  type RuleRow,
} from '../../session/settingsFields';
import { Icon } from '../icon';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import { SecretInput } from './secret-input';
import { SelectMenu } from './select-menu';

/** What `model` fields offer: `provider/model-id` strings (the desktop's `SettingsFieldModels`). */
export const SettingsFieldModels = createContext<readonly string[]>([]);

/*
 * The CLI settings form's controls, one per `FieldSpec` kind (the desktop's
 * `components/cli/SettingsFields.tsx`). Labels come from
 * `<keyPrefix>.field.<id>`, descriptions from `<keyPrefix>.hint.<id>`, option
 * labels from `<keyPrefix>.option.<id>.<value>`.
 */

const key = (value: string): MessageKey => value as MessageKey;

/** Option id for "key not set". */
const UNSET = '__unset';

/** One field: label, hint with the key path, and its control (beside the label, or below it for text). */
function FieldFrame({ label, hint, id, control, children }: { label: string; hint: string; id: string; control?: ReactNode; children?: ReactNode }) {
  return (
    <View className="gap-2 px-4 py-3">
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="body" weight="regular">{label}</Text>
          <Text variant="body-2" tone="secondary">
            {hint ? `${hint} ` : ''}
            <Text variant="caption-1" tone="tertiary" className="font-mono">{id}</Text>
          </Text>
        </View>
        {control}
      </View>
      {children}
    </View>
  );
}

export function SettingsField({ field, keyPrefix, value, onChange }: {
  field: FieldSpec; keyPrefix: string; value: unknown; onChange: (value: unknown) => void;
}) {
  const t = useT();
  const id = fieldId(field.path);
  const label = t(key(`${keyPrefix}.field.${id}`));
  const hint = t(key(`${keyPrefix}.hint.${id}`));
  const frame = { label, hint, id };
  const optionText = (option: OptionValue) => t(key(`${keyPrefix}.option.${id}.${String(option)}`));

  switch (field.kind) {
    case 'bool':
    case 'enum': {
      const options: OptionValue[] = field.kind === 'bool' ? [true, false] : field.options;
      const optionLabel = (option: OptionValue) => (field.kind === 'bool' ? t(option ? 'cliSettings.on' : 'cliSettings.off') : optionText(option));
      // A value the CLI accepts but the list lacks (a custom theme) stays selectable, so it is shown and kept.
      const known = value === undefined || options.some((option) => option === value);
      const custom = known ? null : optionId(value);
      const fallback = field.kind === 'enum' ? field.default : undefined;
      const unsetText = fallback === undefined ? t('cliSettings.unset') : t('cliSettings.defaultValue', { value: optionLabel(fallback) });
      const choices = [
        { id: UNSET, label: unsetText },
        ...options.map((option) => ({ id: optionId(option), label: optionLabel(option) })),
        ...(custom ? [{ id: custom, label: typeof value === 'string' ? value : custom }] : []),
      ];
      return (
        <FieldFrame {...frame} control={(
          <SelectMenu
            label={label}
            value={value === undefined ? UNSET : optionId(value)}
            options={choices}
            onChange={(next) => {
              if (next === UNSET) onChange(undefined);
              else if (next !== custom) onChange(options.find((option) => optionId(option) === next));
            }}
          />
        )} />
      );
    }
    case 'disable':
      return (
        <FieldFrame {...frame} control={(
          <SelectMenu
            label={label}
            value={value === 'disable' ? 'disable' : UNSET}
            options={[{ id: UNSET, label: t('cliSettings.allowed') }, { id: 'disable', label: t('cliSettings.disabled') }]}
            onChange={(next) => onChange(next === 'disable' ? 'disable' : undefined)}
          />
        )} />
      );
    case 'text':
      return (
        <FieldFrame {...frame}>
          <Input>
            <InputField
              value={typeof value === 'string' ? value : ''}
              onChangeText={(next) => onChange(next.trim() ? next : undefined)}
              accessibilityLabel={label}
              placeholder={field.placeholder ?? t('cliSettings.unset')}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </Input>
        </FieldFrame>
      );
    case 'longtext':
      return (
        <FieldFrame {...frame}>
          <Textarea>
            <TextareaInput
              value={typeof value === 'string' ? value : ''}
              onChangeText={(next) => onChange(next.trim() ? next : undefined)}
              accessibilityLabel={label}
              placeholder={field.placeholder}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </Textarea>
        </FieldFrame>
      );
    case 'integer':
      return (
        <IntegerField frame={frame} min={field.min} max={field.max} value={value} onChange={onChange}
          placeholder={field.default === undefined ? t('cliSettings.unset') : t('cliSettings.defaultValue', { value: String(field.default) })} />
      );
    case 'switch':
      return (
        <FieldFrame {...frame} control={(
          <Switch value={typeof value === 'boolean' ? value : field.default} onValueChange={onChange} accessibilityLabel={label} />
        )} />
      );
    case 'limit':
      return <LimitField frame={frame} field={field} nullLabel={optionText('null')} value={value} onChange={onChange} />;
    case 'secret':
      return <SecretField frame={frame} placeholder={field.secretPlaceholder} value={value} onChange={onChange} />;
    case 'model':
      return <ModelField frame={frame} field={field} optionText={optionText} value={value} onChange={onChange} />;
    case 'rules':
      return <RulesField frame={frame} field={field} actionLabel={optionText} value={value} onChange={onChange} />;
    case 'lines':
      return <LinesField frame={frame} placeholder={field.placeholder} value={value} onChange={onChange} />;
    case 'attribution':
      return <AttributionField frame={frame} value={value} onChange={onChange} />;
  }
}

type Frame = { label: string; hint: string; id: string };

function IntegerField({ frame, min, max, value, onChange, placeholder, bare = false }: {
  frame: Frame; min: number; max: number; value: unknown; onChange: (value: unknown) => void; placeholder: string;
  /** Only the input, under another control. */
  bare?: boolean;
}) {
  const t = useT();
  const [text, setText] = useState(typeof value === 'number' ? String(value) : '');
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    // Follow outside changes (a reload) without fighting the user's typing.
    setSeen(value);
    const typed = text.trim() === '' ? undefined : Number(text);
    if (value !== typed) setText(typeof value === 'number' ? String(value) : '');
  }
  const parsed = Number(text);
  const invalid = text.trim() !== '' && !(Number.isInteger(parsed) && parsed >= min && parsed <= max);
  const input = (
    <>
      <Input isInvalid={invalid}>
        <InputField
          value={text}
          onChangeText={(next) => {
            setText(next);
            const number = Number(next);
            if (next.trim() === '') onChange(undefined);
            else if (Number.isInteger(number) && number >= min && number <= max) onChange(number);
          }}
          accessibilityLabel={frame.label}
          placeholder={placeholder}
          keyboardType="number-pad"
          inputMode="numeric"
        />
      </Input>
      {invalid ? <Text variant="body-2" className="text-destructive">{t('cliSettings.integerRange', { min, max })}</Text> : null}
    </>
  );
  return bare ? input : <FieldFrame {...frame}>{input}</FieldFrame>;
}

function LimitField({ frame, field, nullLabel, value, onChange }: {
  frame: Frame; field: Extract<FieldSpec, { kind: 'limit' }>; nullLabel: string; value: unknown; onChange: (value: unknown) => void;
}) {
  const t = useT();
  const mode = limitMode(value);
  return (
    <FieldFrame {...frame} control={(
      <SelectMenu<LimitMode>
        label={frame.label}
        value={mode}
        options={[
          { id: 'default', label: t('cliSettings.defaultValue', { value: String(field.default) }) },
          { id: 'null', label: nullLabel },
          { id: 'custom', label: t('cliSettings.limitCustom') },
        ]}
        onChange={(next) => onChange(limitValue(field, next))}
      />
    )}>
      {mode === 'custom' ? (
        <IntegerField bare frame={frame} min={field.min} max={field.max} placeholder="" value={value}
          onChange={(next) => onChange(next === undefined ? field.default : next)} />
      ) : null}
    </FieldFrame>
  );
}

function SecretField({ frame, placeholder, value, onChange }: { frame: Frame; placeholder: string; value: unknown; onChange: (value: unknown) => void }) {
  const t = useT();
  const view = secretView(value, placeholder);
  // Whether a stored value is behind the field: emptying a replacement goes back to it.
  const [stored, setStored] = useState(view.stored);
  if (view.stored && !stored) setStored(true);
  const change = (next: string) => onChange(secretChange(next, stored, placeholder));
  const hint = view.stored ? t('cliSettings.secretStored') : t('cliSettings.unset');
  return (
    <FieldFrame {...frame} control={value !== undefined ? (
      <Button size="sm" variant="ghost" onPress={() => { setStored(false); onChange(undefined); }}>
        <ButtonText>{t('cliSettings.secretClear')}</ButtonText>
      </Button>
    ) : undefined}>
      {/* `$ENV` and `!command` references name where the secret lives; they are shown as typed. */}
      {view.reference ? (
        <Input>
          <InputField value={view.text} onChangeText={change} accessibilityLabel={frame.label} autoCapitalize="none" autoCorrect={false} className="font-mono" />
        </Input>
      ) : (
        <SecretInput value={view.text} onChangeText={change} label={frame.label} placeholder={hint} />
      )}
    </FieldFrame>
  );
}

function ModelField({ frame, field, optionText, value, onChange }: {
  frame: Frame; field: Extract<FieldSpec, { kind: 'model' }>; optionText: (option: OptionValue) => string; value: unknown; onChange: (value: unknown) => void;
}) {
  const t = useT();
  const models = useContext(SettingsFieldModels);
  const extra = field.extra ?? [];
  const current = modelKey(value);
  const choices = modelChoices(field, models, value);
  return (
    <FieldFrame {...frame} control={(
      <SelectMenu
        label={frame.label}
        value={current ?? UNSET}
        options={[
          { id: UNSET, label: t('cliSettings.unset') },
          ...choices.map((choice) => ({ id: choice, label: extra.includes(choice) ? optionText(choice) : choice })),
        ]}
        onChange={(next) => {
          if (next === UNSET) onChange(undefined);
          else if (next !== current) onChange(modelValue(field, next));
        }}
      />
    )} />
  );
}

function RulesField({ frame, field, actionLabel, value, onChange }: {
  frame: Frame; field: Extract<FieldSpec, { kind: 'rules' }>; actionLabel: (action: string) => string; value: unknown; onChange: (value: unknown) => void;
}) {
  const t = useT();
  const [rows, setRows] = useState(() => ruleRows(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    // Follow outside changes (a reload) without fighting the user's typing.
    setSeen(value);
    if (!rulesMatch(rows, value)) setRows(ruleRows(value));
  }
  const commit = (next: RuleRow[]) => {
    setRows(next);
    const nextValue = rulesValue(next);
    setSeen(nextValue);
    onChange(nextValue);
  };
  const update = (rowKey: number, changes: Partial<RuleRow>) => commit(rows.map((row) => (row.key === rowKey ? { ...row, ...changes } : row)));
  const duplicates = duplicatePatterns(rows);
  return (
    <FieldFrame {...frame}>
      {rows.map((row, index) => {
        const duplicate = duplicates.has(row.pattern.trim());
        const reason = ruleReason(row.action);
        const selected = ruleAction(row.action);
        return (
          <View key={row.key} className="gap-1.5 rounded-xl border border-border-button-default bg-background-primary-default p-2.5">
            <Input isInvalid={duplicate}>
              <InputField
                value={row.pattern}
                onChangeText={(pattern) => update(row.key, { pattern })}
                accessibilityLabel={t('cliSettings.rulePattern')}
                placeholder={field.placeholder}
                autoCapitalize="none"
                autoCorrect={false}
                className="font-mono"
              />
            </Input>
            {duplicate ? <Text variant="body-2" tone="danger">{t('cliSettings.ruleDuplicate')}</Text> : null}
            <View className="flex-row items-center gap-1">
              <SelectMenu
                label={t('cliSettings.ruleAction')}
                value={selected}
                options={field.actions.map((action) => ({ id: action, label: actionLabel(action) }))}
                onChange={(action) => update(row.key, { action: withRuleAction(field, row.action, action) })}
              />
              <View className="flex-1" />
              <Button size="icon" variant="ghost" accessibilityLabel={t('cliSettings.ruleMoveUp')} isDisabled={index === 0} onPress={() => commit(moveRule(rows, index, -1))}>
                <Icon name="arrow-up" size={18} className="text-foreground-icon-secondary" />
              </Button>
              <Button size="icon" variant="ghost" accessibilityLabel={t('cliSettings.ruleMoveDown')} isDisabled={index === rows.length - 1} onPress={() => commit(moveRule(rows, index, 1))}>
                <Icon name="arrow-down" size={18} className="text-foreground-icon-secondary" />
              </Button>
              <Button size="icon" variant="ghost" accessibilityLabel={t('cliSettings.ruleRemove')} onPress={() => commit(rows.filter((item) => item.key !== row.key))}>
                <Icon name="trash-outline" size={18} className="text-foreground-icon-secondary" />
              </Button>
            </View>
            {reason ? <Text variant="caption-1" tone="secondary">{t('cliSettings.ruleReason', { reason })}</Text> : null}
          </View>
        );
      })}
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost" onPress={() => commit([...rows, { key: newRuleKey(), pattern: '', action: field.actions[0] ?? '' }])}>
          <Icon name="add" size={16} className="text-foreground-icon-primary" />
          <ButtonText>{t('cliSettings.ruleAdd')}</ButtonText>
        </Button>
        {rows.length > 1 ? <Text variant="caption-1" tone="secondary" className="flex-1 text-right">{t('cliSettings.ruleOrderHint')}</Text> : null}
      </View>
    </FieldFrame>
  );
}

const linesOf = (source: string) => source.split('\n').map((line) => line.trim()).filter(Boolean);
const linesText = (current: unknown) => (Array.isArray(current) ? current.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join('\n') : '');

function LinesField({ frame, placeholder, value, onChange }: { frame: Frame; placeholder?: string; value: unknown; onChange: (value: unknown) => void }) {
  const [text, setText] = useState(() => linesText(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (JSON.stringify(linesOf(text)) !== JSON.stringify(Array.isArray(value) ? value : [])) setText(linesText(value));
  }
  return (
    <FieldFrame {...frame}>
      <Textarea>
        <TextareaInput
          value={text}
          onChangeText={(next) => {
            setText(next);
            const items = linesOf(next);
            onChange(items.length > 0 ? items : undefined);
          }}
          accessibilityLabel={frame.label}
          placeholder={placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          className="font-mono"
        />
      </Textarea>
    </FieldFrame>
  );
}

type AttributionMode = 'default' | 'hidden' | 'custom';

function AttributionField({ frame, value, onChange }: { frame: Frame; value: unknown; onChange: (value: unknown) => void }) {
  const t = useT();
  // An empty string is both "hidden" and a custom text being typed, so the
  // mode is kept here rather than derived from the value alone.
  const [mode, setMode] = useState<AttributionMode>(typeof value !== 'string' ? 'default' : value === '' ? 'hidden' : 'custom');
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (typeof value !== 'string') setMode('default');
    else if (value !== '') setMode('custom');
    else if (mode === 'default') setMode('hidden');
  }
  const text = typeof value === 'string' ? value : '';
  const choose = (next: AttributionMode) => {
    setMode(next);
    onChange(next === 'default' ? undefined : next === 'hidden' ? '' : text);
  };
  return (
    <FieldFrame {...frame} control={(
      <SelectMenu
        label={frame.label}
        value={mode}
        options={[
          { id: 'default', label: t('cliSettings.attributionDefault') },
          { id: 'hidden', label: t('cliSettings.attributionHidden') },
          { id: 'custom', label: t('cliSettings.attributionCustom') },
        ]}
        onChange={choose}
      />
    )}>
      {mode === 'custom' ? (
        <Textarea>
          <TextareaInput value={text} onChangeText={onChange} accessibilityLabel={frame.label} autoCapitalize="none" autoCorrect={false} className="font-mono" />
        </Textarea>
      ) : null}
    </FieldFrame>
  );
}
