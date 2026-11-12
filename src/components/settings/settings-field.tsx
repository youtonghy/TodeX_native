import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { fieldId, optionId, type FieldSpec, type OptionValue } from '../../session/cliSettings';
import { Input, InputField } from '../ui/input';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import { SelectMenu } from './select-menu';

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
          <Text size="md">{label}</Text>
          <Text size="sm" className="text-muted-foreground">
            {hint ? `${hint} ` : ''}
            <Text size="xs" className="font-mono text-muted-foreground">{id}</Text>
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
      const choices = [
        { id: UNSET, label: t('cliSettings.unset') },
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
      return <IntegerField frame={frame} min={field.min} max={field.max} value={value} onChange={onChange} />;
    case 'lines':
      return <LinesField frame={frame} placeholder={field.placeholder} value={value} onChange={onChange} />;
    case 'attribution':
      return <AttributionField frame={frame} value={value} onChange={onChange} />;
  }
}

type Frame = { label: string; hint: string; id: string };

function IntegerField({ frame, min, max, value, onChange }: { frame: Frame; min: number; max: number; value: unknown; onChange: (value: unknown) => void }) {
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
  return (
    <FieldFrame {...frame}>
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
          placeholder={t('cliSettings.unset')}
          keyboardType="number-pad"
          inputMode="numeric"
        />
      </Input>
      {invalid ? <Text size="sm" className="text-destructive">{t('cliSettings.integerRange', { min, max })}</Text> : null}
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
