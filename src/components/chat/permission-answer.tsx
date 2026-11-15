import {
  isRejectPermissionOption,
  permissionAcceptsFeedback,
  permissionFieldAnswered,
  permissionFieldPicks,
  permissionFormAnswer,
  permissionOptionLabel,
  type PermissionAnswerData,
  type PermissionField,
  type PermissionForm,
  type PermissionFormError,
} from '@todex/protocol/permissionForm';
import { permissionActions, type PendingRequest, type PermissionOption } from '@todex/protocol/todex';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { Field } from '../field';
import { Icon } from '../icon';
import { Tag } from '../tag';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';

// Answer forms of the permission card, after the desktop's
// `ConversationRunStatus` (`PermissionResponseForm`, `UserInputQuestions`):
// the form logic is the protocol's, shared with the desktop's.

export type PermissionSelect = (option: boolean | PermissionOption, data?: PermissionAnswerData) => void;

type Translate = ReturnType<typeof useT>;

const ERROR_KEYS: Record<PermissionFormError['code'], MessageKey> = {
  unsupported: 'runStatus.unsupportedForm',
  required: 'runStatus.fieldRequired',
  choose: 'runStatus.fieldChoose',
  integer: 'runStatus.fieldInteger',
  number: 'runStatus.fieldNumber',
  range: 'runStatus.fieldRange',
  length: 'runStatus.fieldLength',
};

const LABEL_KEYS = {
  approve: 'runStatus.approve',
  reject: 'runStatus.reject',
  rejectStop: 'runStatus.rejectStop',
  allowOnce: 'runStatus.allowOnce',
  allowSession: 'runStatus.allowSession',
  allowConversation: 'runStatus.allowConversation',
} as const satisfies Record<string, MessageKey>;

/** Shared approval names are translated; provider-specific ones (plan review, answer choices) stay as sent. */
export function optionLabel(option: boolean | PermissionOption, t: Translate): string {
  const label = permissionOptionLabel(option);
  if (label) return t(LABEL_KEYS[label]);
  return typeof option === 'boolean' ? '' : option.name;
}

const optionKey = (option: boolean | PermissionOption) => (typeof option === 'boolean' ? String(option) : option.optionId);

/** An extension prompt without a message gets a generic question. */
function fieldLabel(field: PermissionField, form: PermissionForm, t: Translate): string {
  if (field.label) return field.label;
  return form.method === 'confirm' ? t('runStatus.confirmQuestion') : t('runStatus.yourAnswer');
}

function answerOf(form: PermissionForm, values: Record<string, string>, others: Record<string, string>, t: Translate):
  { data: PermissionAnswerData } | { error: string } {
  const answer = permissionFormAnswer(form, values, others);
  if ('data' in answer) return answer;
  const label = answer.error.label || (form.fields[0] ? fieldLabel(form.fields[0], form, t) : '');
  return { error: t(ERROR_KEYS[answer.error.code], { label }) };
}

function RejectButtons({ request, onSelect, disabled }: { request: PendingRequest; onSelect: PermissionSelect; disabled: boolean }) {
  const t = useT();
  return permissionActions(request).filter(isRejectPermissionOption).map((option) => (
    <Button key={optionKey(option)} size="sm" variant="ghost" isDisabled={disabled} onPress={() => onSelect(option)}>
      <ButtonText className="text-destructive">{optionLabel(option, t)}</ButtonText>
    </Button>
  ));
}

/** One answer row: a pick mark, the label and its description. */
function ChoiceRow({ label, description, selected, multiple, onPress }: {
  label: string; description?: string; selected: boolean; multiple: boolean; onPress: () => void;
}) {
  const mark = multiple ? (selected ? 'checkbox' : 'square-outline') : (selected ? 'radio-button-on' : 'radio-button-off');
  return (
    <Pressable
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      className={`min-h-11 flex-row items-center gap-3 rounded-xl border px-3 py-2 ${selected ? 'border-primary bg-accent' : 'border-border active:bg-accent'}`}
    >
      <View className="min-w-0 flex-1">
        <Text size="sm" className="font-medium">{label}</Text>
        {description ? <Text size="xs" className="text-muted-foreground">{description}</Text> : null}
      </View>
      <Icon name={mark} size={18} className={selected ? 'text-primary' : 'text-muted-foreground'} />
    </Pressable>
  );
}

/**
 * `user_input` questions one at a time (Claude AskUserQuestion, Codex
 * requestUserInput): the options and the optional custom answer, header
 * chips to jump between questions, then submit once every one is answered.
 */
export function QuestionDeck({ request, form, onSelect, busy }: {
  request: PendingRequest; form: PermissionForm; onSelect: PermissionSelect; busy: boolean;
}) {
  const t = useT();
  const { fields } = form;
  const [index, setIndex] = useState(0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [others, setOthers] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const submit = permissionActions(request).find((option) => typeof option !== 'boolean' && option.kind === 'answer');
  const field = fields[Math.min(index, fields.length - 1)];
  if (!field) return null;
  const last = index >= fields.length - 1;
  const answered = fields.map((item) => permissionFieldAnswered(item, values, others));
  const picks = permissionFieldPicks(values[field.id]);
  const otherText = others[field.id] ?? '';
  const otherSelected = Boolean(field.other && otherText.trim() && (field.multiple || !picks.size));
  const headerOf = (item: PermissionField, position: number) => item.header || t('runStatus.questionNumber', { index: position + 1 });

  const pick = (choice: number) => {
    setError('');
    setValues((previous) => {
      if (!field.multiple) return { ...previous, [field.id]: String(choice) };
      const next = permissionFieldPicks(previous[field.id]);
      if (next.has(choice)) next.delete(choice); else next.add(choice);
      return { ...previous, [field.id]: [...next].sort((a, b) => a - b).join(',') };
    });
  };
  // A custom answer replaces a single pick.
  const setOther = (text: string) => {
    setError('');
    setOthers((previous) => ({ ...previous, [field.id]: text }));
    if (!field.multiple && text.trim() && values[field.id]) setValues((previous) => ({ ...previous, [field.id]: '' }));
  };
  const advance = () => {
    if (!answered[index]) return;
    if (!last) { setIndex(index + 1); return; }
    const missing = answered.indexOf(false);
    if (missing >= 0) { setIndex(missing); return; }
    if (!submit) return;
    const answer = answerOf(form, values, others, t);
    if ('error' in answer) setError(answer.error);
    else onSelect(submit, answer.data);
  };

  return (
    <View className="gap-3">
      {fields.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1.5">
          {fields.map((item, position) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ selected: position === index }}
              onPress={() => setIndex(position)}
              className={`flex-row items-center gap-1 rounded-full px-2.5 py-1 ${position === index ? 'bg-primary' : 'bg-muted'}`}
            >
              {answered[position] ? <Icon name="checkmark" size={13} className={position === index ? 'text-primary-foreground' : 'text-success'} /> : null}
              <Text size="xs" className={`font-medium ${position === index ? 'text-primary-foreground' : 'text-foreground'}`}>{headerOf(item, position)}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <View className="gap-1">
        <View className="flex-row items-center gap-2">
          <Tag tone="accent">{headerOf(field, index)}</Tag>
          <Text size="xs" className="text-muted-foreground">
            {!field.choices ? t('runStatus.freeAnswer') : field.multiple ? t('runStatus.multiChoice') : t('runStatus.singleChoice')}
          </Text>
          {fields.length > 1 ? <Text size="xs" className="ml-auto text-muted-foreground">{`${index + 1} / ${fields.length}`}</Text> : null}
        </View>
        <Text className="font-medium" selectable>{field.label}</Text>
      </View>
      {field.choices ? (
        <View className="gap-2">
          {field.choices.map((choice, choiceIndex) => (
            <ChoiceRow
              key={`${field.id}:${choiceIndex}`}
              label={choice.label}
              description={choice.description}
              selected={picks.has(choiceIndex)}
              multiple={field.multiple === true}
              onPress={() => pick(choiceIndex)}
            />
          ))}
          {field.other ? (
            <Input className={otherSelected ? 'border-primary' : undefined}>
              <InputField
                value={otherText}
                onChangeText={setOther}
                accessibilityLabel={t('runStatus.customAnswer')}
                placeholder={field.multiple ? t('runStatus.customAnswerExtra') : t('runStatus.customAnswerPlaceholder')}
                autoCorrect={false}
              />
            </Input>
          ) : null}
        </View>
      ) : field.secret ? (
        <Input>
          <InputField
            value={values[field.id] ?? ''}
            onChangeText={(text) => { setError(''); setValues((previous) => ({ ...previous, [field.id]: text })); }}
            accessibilityLabel={field.label}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
          />
        </Input>
      ) : (
        <Textarea>
          <TextareaInput
            value={values[field.id] ?? ''}
            onChangeText={(text) => { setError(''); setValues((previous) => ({ ...previous, [field.id]: text })); }}
            accessibilityLabel={field.label}
            placeholder={t('runStatus.freeAnswerPlaceholder')}
          />
        </Textarea>
      )}
      {error ? <Text size="sm" className="text-destructive">{error}</Text> : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <RejectButtons request={request} onSelect={onSelect} disabled={busy} />
        <View className="ml-auto flex-row gap-2">
          {fields.length > 1 ? (
            <Button size="sm" variant="secondary" isDisabled={index === 0} onPress={() => setIndex(index - 1)}>
              <ButtonText>{t('runStatus.prevQuestion')}</ButtonText>
            </Button>
          ) : null}
          {!last ? (
            <Button size="sm" isDisabled={!answered[index]} onPress={advance}>
              <ButtonText>{t('runStatus.nextQuestion')}</ButtonText>
            </Button>
          ) : submit ? (
            <Button size="sm" isDisabled={busy || !answered.every(Boolean)} onPress={advance}>
              <ButtonText>{t('runStatus.submitAnswer')}</ButtonText>
            </Button>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function BooleanOrChoices({ field, value, onChange, t }: { field: PermissionField; value: string; onChange: (value: string) => void; t: Translate }) {
  const choices = field.choices
    ? field.choices.map((choice, index) => ({ label: choice.label, description: choice.description, value: String(index) }))
    : [{ label: t('runStatus.yes'), description: undefined, value: 'true' }, { label: t('runStatus.no'), description: undefined, value: 'false' }];
  return (
    <View className="gap-2">
      {choices.map((choice) => (
        <ChoiceRow
          key={choice.value}
          label={choice.label}
          description={choice.description}
          selected={value === choice.value}
          multiple={false}
          onPress={() => onChange(choice.value)}
        />
      ))}
    </View>
  );
}

/**
 * Elicitation schemas, URL verifications and Pi extension prompts: the
 * fields, submit (the `answer` option) and the reject options.
 */
export function PermissionFormView({ request, form, onSelect, busy }: {
  request: PendingRequest; form: PermissionForm; onSelect: PermissionSelect; busy: boolean;
}) {
  const t = useT();
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const submit = permissionActions(request).find((option) => typeof option !== 'boolean' && option.kind === 'answer');
  const update = (id: string, value: string) => { setError(''); setValues((previous) => ({ ...previous, [id]: value })); };
  const send = () => {
    if (!submit) return;
    const answer = answerOf(form, values, {}, t);
    if ('error' in answer) setError(answer.error);
    else onSelect(submit, answer.data);
  };
  const url = form.mode === 'url' ? form.url : undefined;
  return (
    <View className="gap-3">
      {url ? (
        <View className="items-start gap-1">
          <Button size="sm" variant="outline" onPress={() => { void WebBrowser.openBrowserAsync(url); }}>
            <ButtonText>{t('runStatus.openVerify')}</ButtonText>
            <Icon name="open-outline" size={14} className="text-foreground" />
          </Button>
          {/* The agent picks this address: show where it leads before it opens. */}
          <Text size="xs" className="text-muted-foreground">{new URL(url).host}</Text>
          <Text size="sm" className="text-muted-foreground">{t('runStatus.verifyHint')}</Text>
        </View>
      ) : null}
      {form.unsupported ? <Text size="sm" className="text-muted-foreground">{t('runStatus.unsupportedForm')}</Text> : null}
      {form.fields.map((field) => {
        const value = values[field.id] ?? field.initial ?? '';
        const label = fieldLabel(field, form, t);
        return (
          <Field key={field.id} label={label} hint={field.description} isRequired={field.required}>
            {field.choices || field.type === 'boolean' ? (
              <BooleanOrChoices field={field} value={value} onChange={(next) => update(field.id, next)} t={t} />
            ) : field.multiline ? (
              <Textarea>
                <TextareaInput value={value} onChangeText={(text) => update(field.id, text)} accessibilityLabel={label} />
              </Textarea>
            ) : (
              <Input>
                <InputField
                  value={value}
                  onChangeText={(text) => update(field.id, text)}
                  accessibilityLabel={label}
                  secureTextEntry={field.secret}
                  keyboardType={field.type === 'number' || field.type === 'integer' ? 'decimal-pad' : 'default'}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </Input>
            )}
          </Field>
        );
      })}
      {error ? <Text size="sm" className="text-destructive">{error}</Text> : null}
      <View className="flex-row flex-wrap gap-2">
        {submit ? (
          <Button size="sm" isDisabled={busy || form.unsupported} onPress={send}>
            <ButtonText>{form.mode === 'url' ? t('runStatus.urlDone') : t('runStatus.submitAnswer')}</ButtonText>
          </Button>
        ) : null}
        <RejectButtons request={request} onSelect={onSelect} disabled={busy} />
      </View>
    </View>
  );
}

/**
 * Plain approvals: one button per option. A plan review's "request changes"
 * also takes written feedback (the daemon accepts `reject_once` with
 * `{ feedback }` for `kind: "plan"`), and its buttons read as approving or
 * revising the plan.
 */
export function PermissionButtons({ request, onSelect, busy }: { request: PendingRequest; onSelect: PermissionSelect; busy: boolean }) {
  const t = useT();
  const [feedback, setFeedback] = useState('');
  const actions = permissionActions(request);
  const feedbackOption = actions.find((option) => permissionAcceptsFeedback(request, option));
  const planReview = request.data.kind === 'plan';
  const label = (option: boolean | PermissionOption, allow: boolean) => (
    planReview && allow ? t('runStatus.planApprove')
      : planReview && option === feedbackOption ? t('runStatus.planRequestChanges')
        : optionLabel(option, t)
  );
  return (
    <View className="gap-2">
      {feedbackOption ? (
        <Field label={t('runStatus.feedbackLabel')}>
          <Textarea>
            <TextareaInput value={feedback} onChangeText={setFeedback} placeholder={t('runStatus.feedbackPlaceholder')} accessibilityLabel={t('runStatus.feedbackLabel')} />
          </Textarea>
        </Field>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {actions.map((option) => {
          const reject = isRejectPermissionOption(option);
          const allow = typeof option === 'boolean' ? option : option.kind.startsWith('allow');
          const withFeedback = option === feedbackOption && feedback.trim() !== '';
          return (
            <Button
              key={optionKey(option)}
              size="sm"
              variant={reject ? (typeof option !== 'boolean' && option.kind === 'abort_turn' ? 'destructive' : 'secondary') : 'default'}
              isDisabled={busy}
              onPress={() => onSelect(option, withFeedback ? { feedback: feedback.trim() } : undefined)}
            >
              {allow ? <Icon name="checkmark" size={14} className="text-primary-foreground" /> : null}
              <ButtonText>{label(option, allow)}</ButtonText>
            </Button>
          );
        })}
      </View>
    </View>
  );
}
