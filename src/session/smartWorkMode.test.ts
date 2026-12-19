import type { ProviderModelDescriptor, SkillCatalogDescriptor } from '@todex/protocol/v2';
import type { KeyValueStore } from '../platform/storage';
import {
  DEFAULT_SMART_WORK_MODE,
  mergeSmartSkill,
  normalizeSmartWorkModeConfig,
  resolveSmartStage,
  smartPromptFields,
  smartPromptPhase,
  smartRunFinished,
  smartWorkModeAvailable,
  SmartWorkModeStore,
  type SmartWorkModeConfig,
} from './smartWorkMode';

const model = (id: string, extra: Partial<ProviderModelDescriptor> = {}): ProviderModelDescriptor => ({
  id,
  displayName: id,
  description: '',
  isDefault: false,
  supportedReasoningEfforts: [],
  ...extra,
});

const skill = (name: string, extra: Partial<SkillCatalogDescriptor> = {}): SkillCatalogDescriptor => ({
  resourceId: `res:${name}`,
  name,
  description: '',
  source: 'shared-user',
  scope: 'user',
  valid: true,
  active: true,
  ...extra,
});

const flushSaves = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function memoryKv(initial: Record<string, unknown> = {}): { kv: KeyValueStore; map: Map<string, unknown> } {
  const map = new Map<string, unknown>(Object.entries(initial));
  return {
    map,
    kv: {
      getJson: async (key) => (map.has(key) ? map.get(key) : null),
      setJson: async (key, value) => { map.set(key, value); },
      remove: async (key) => { map.delete(key); },
    },
  };
}

test('normalizeSmartWorkModeConfig keeps defaults, explicit null efforts, and trims strings', () => {
  expect(normalizeSmartWorkModeConfig(null)).toEqual(DEFAULT_SMART_WORK_MODE);
  expect(normalizeSmartWorkModeConfig({
    plan: { model: '  claude-fable  ', reasoningEffort: null, skill: '  architect  ' },
    execute: { model: '', reasoningEffort: ' high ' },
  })).toEqual({
    plan: { model: 'claude-fable', reasoningEffort: null, skill: 'architect' },
    execute: { model: DEFAULT_SMART_WORK_MODE.execute.model, reasoningEffort: 'high' },
  });
});

test('smartWorkModeAvailable requires claude-code with plan support and auto permission mode', () => {
  expect(smartWorkModeAvailable('claude-code', { modes: ['ask', 'auto'], supportsPlan: true })).toBe(true);
  expect(smartWorkModeAvailable('codex', { modes: ['ask', 'auto'], supportsPlan: true })).toBe(false);
  expect(smartWorkModeAvailable('claude-code', { modes: ['ask', 'auto'], supportsPlan: false })).toBe(false);
  expect(smartWorkModeAvailable('claude-code', { modes: ['ask', 'accept-edits'], supportsPlan: true })).toBe(false);
  expect(smartWorkModeAvailable('claude-code', undefined)).toBe(false);
});

test('resolveSmartStage falls back to default or first model and supported reasoning effort', () => {
  const models = [
    model('first', { supportedReasoningEfforts: ['low', 'medium'], defaultReasoningEffort: 'low' }),
    model('def', { isDefault: true, supportedReasoningEfforts: ['medium', 'high'], defaultReasoningEffort: 'high' }),
  ];
  expect(resolveSmartStage({ model: 'missing', reasoningEffort: 'medium' }, models)).toEqual({ model: 'def', reasoningEffort: 'medium' });
  expect(resolveSmartStage({ model: 'missing', reasoningEffort: 'low' }, models)).toEqual({ model: 'def', reasoningEffort: 'high' });
  expect(resolveSmartStage({ model: 'first', reasoningEffort: null }, models)).toEqual({ model: 'first', reasoningEffort: null });
  expect(resolveSmartStage({ model: 'custom', reasoningEffort: 'high' }, [])).toEqual({ model: 'custom', reasoningEffort: 'high' });
});

test('smartPromptFields resolves plan and execute prompts, preferring active valid skills', () => {
  const models = [
    model('claude-fable-5-2', { supportedReasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium' }),
    model('claude-opus-5-5', { supportedReasoningEfforts: ['medium', 'high'], defaultReasoningEffort: 'high' }),
  ];
  const config: SmartWorkModeConfig = {
    plan: { model: 'claude-fable-5-2', reasoningEffort: 'high', skill: 'write-plan' },
    execute: { model: 'claude-opus-5-5', reasoningEffort: 'medium' },
  };
  const skills = [
    skill('write-plan', { resourceId: 'inactive', active: false, valid: true }),
    skill('write-plan', { resourceId: 'active', active: true, valid: true }),
  ];

  expect(smartPromptFields(config, 'plan', models, skills)).toEqual({
    workMode: 'plan',
    model: 'claude-fable-5-2',
    reasoningEffort: 'high',
    afterPlan: { model: 'claude-opus-5-5', reasoningEffort: 'medium', permissionMode: 'auto' },
    skill: { resourceId: 'active', name: 'write-plan' },
  });

  expect(smartPromptFields(config, 'plan', models, [skill('other')])).toEqual({
    workMode: 'plan',
    model: 'claude-fable-5-2',
    reasoningEffort: 'high',
    afterPlan: { model: 'claude-opus-5-5', reasoningEffort: 'medium', permissionMode: 'auto' },
    missingSkill: 'write-plan',
  });

  expect(smartPromptFields(config, 'execute', models, skills)).toEqual({
    workMode: 'implement',
    model: 'claude-opus-5-5',
    reasoningEffort: 'medium',
    permissionMode: 'auto',
  });
  expect(smartPromptFields(config, 'execute', models, skills, true)).toEqual({
    workMode: 'implement',
    model: 'claude-opus-5-5',
    reasoningEffort: 'medium',
    permissionMode: 'auto',
    replan: { model: 'claude-fable-5-2', reasoningEffort: 'high' },
  });
  expect(smartPromptPhase(config, 'execute', [])).toBe('execute');
  expect(smartPromptPhase(config, 'execute', [{ name: 'write-plan' }])).toBe('plan');

  expect(mergeSmartSkill([{ resourceId: 'active', name: 'write-plan' }], { resourceId: 'active', name: 'write-plan' })).toEqual([
    { resourceId: 'active', name: 'write-plan' },
  ]);
  expect(mergeSmartSkill([{ resourceId: 'other', name: 'other' }], { resourceId: 'active', name: 'write-plan' })).toEqual([
    { resourceId: 'other', name: 'other' },
    { resourceId: 'active', name: 'write-plan' },
  ]);
});

test('SmartWorkModeStore hydrates, persists config/conversations, and gates replayed plan_handoff by sequence', async () => {
  const { kv, map } = memoryKv({
    'smartWorkMode.v1': {
      plan: { model: 'claude-fable-5-2', reasoningEffort: 'high', skill: 'plan-skill' },
      execute: { model: 'claude-opus-5-5', reasoningEffort: 'low' },
    },
    'smartWorkMode.conversations.v1': {
      'b1:c1': { phase: 'plan', phaseSequence: 10 },
      'b1:bad': { phase: 'unknown', phaseSequence: 1 },
    },
  });
  const store = new SmartWorkModeStore(kv);
  expect(store.hydrated.get()).toBe(false);
  await store.hydrate();
  expect(store.hydrated.get()).toBe(true);
  expect(store.config.get()).toEqual({
    plan: { model: 'claude-fable-5-2', reasoningEffort: 'high', skill: 'plan-skill' },
    execute: { model: 'claude-opus-5-5', reasoningEffort: 'low' },
  });
  expect(store.phase('b1', 'c1')).toBe('plan');
  expect(store.phase('b1', 'bad')).toBeNull();

  // Replaying an older or equal handoff never advances past a later manual plan reset.
  store.applyPlanHandoff('b1', 'c1', 9, false);
  store.applyPlanHandoff('b1', 'c1', 10, false);
  expect(store.phase('b1', 'c1')).toBe('plan');

  // Replaying a newer handoff moves to execute.
  store.applyPlanHandoff('b1', 'c1', 11, false);
  expect(store.phase('b1', 'c1')).toBe('execute');

  // Manually selecting Smart again resets to plan at the current sequence; live handoff always applies.
  store.startPlan('b1', 'c1', 15);
  expect(store.phase('b1', 'c1')).toBe('plan');
  store.applyPlanHandoff('b1', 'c1', 12, true);
  expect(store.phase('b1', 'c1')).toBe('execute');

  await flushSaves();
  expect(map.get('smartWorkMode.conversations.v1')).toEqual({
    'b1:c1': { phase: 'execute', phaseSequence: 15 },
  });
});

test('SmartWorkModeStore handles drafts, forks, clears, ephemeral conversations, and one-time warnings', async () => {
  const { kv, map } = memoryKv();
  const store = new SmartWorkModeStore(kv);
  await store.hydrate();

  // Drafts stay out of persistent storage until adopted into a real conversation.
  store.startPlan('b1', 'new:w1', 0);
  expect(store.phase('b1', 'new:w1')).toBe('plan');
  expect(store.warnMissingSkillOnce('b1', 'new:w1', 'plan-skill')).toBe(true);
  expect(store.warnMissingSkillOnce('b1', 'new:w1', 'plan-skill')).toBe(false);
  expect(map.get('smartWorkMode.conversations.v1')).toBeUndefined();

  store.adoptDraft('b1', 'new:w1', 'c1', 2, false);
  expect(store.phase('b1', 'new:w1')).toBeNull();
  expect(store.phase('b1', 'c1')).toBe('plan');
  // Carrying the draft warning key prevents duplicate toasts right after draft creation.
  expect(store.warnMissingSkillOnce('b1', 'c1', 'plan-skill')).toBe(false);

  store.applyPlanHandoff('b1', 'c1', 5, true, false);
  expect(store.phase('b1', 'c1')).toBe('execute');

  // Forking a smart conversation resets the fork to plan at its copied lastSequence.
  store.forkConversation('b1', 'c1', 'c2', 5);
  expect(store.phase('b1', 'c2')).toBe('plan');
  store.applyPlanHandoff('b1', 'c2', 5, false);
  expect(store.phase('b1', 'c2')).toBe('plan');

  // Ephemeral conversations never hit disk.
  store.startPlan('b1', 'priv1', 0, false);
  store.applyPlanHandoff('b1', 'priv1', 3, true, true);
  expect(store.phase('b1', 'priv1')).toBe('execute');

  await flushSaves();
  expect(map.get('smartWorkMode.conversations.v1')).toEqual({
    'b1:c1': { phase: 'execute', phaseSequence: 5 },
    'b1:c2': { phase: 'plan', phaseSequence: 5 },
  });

  store.clearConversation('b1', 'c1');
  expect(store.phase('b1', 'c1')).toBeNull();
  await flushSaves();
  expect(map.get('smartWorkMode.conversations.v1')).toEqual({
    'b1:c2': { phase: 'plan', phaseSequence: 5 },
  });

  // One-shot smart run: plan_reentered returns to plan; deferred handoff does not finish run; normal completion resets to implement.
  store.startPlan('b1', 'c3', 10);
  store.applyPlanHandoff('b1', 'c3', 12, true);
  expect(store.phase('b1', 'c3')).toBe('execute');
  expect(smartRunFinished({ mode: 'smart', smartPhase: 'execute', smartPhaseSequence: 12 }, 13, true)).toBe(false);
  expect(store.completeExecution('b1', 'c3', 13, true)).toBe(false);
  expect(store.phase('b1', 'c3')).toBe('execute');

  store.applyPlanReentered('b1', 'c3', 14, true);
  expect(store.phase('b1', 'c3')).toBe('plan');
  expect(store.completeExecution('b1', 'c3', 15, false)).toBe(false);

  store.applyPlanHandoff('b1', 'c3', 16, true);
  expect(store.phase('b1', 'c3')).toBe('execute');
  expect(store.completeExecution('b1', 'c3', 16, false)).toBe(false);
  expect(store.completeExecution('b1', 'c3', 17, false)).toBe(true);
  expect(store.phase('b1', 'c3')).toBeNull();
});
