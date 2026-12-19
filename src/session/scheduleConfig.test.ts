import type { ProviderDescriptor, ProviderModelDescriptor } from '@todex/protocol/v2';
import type { KanbanTask } from './kanbanTasks';
import { resolveScheduleAgentConfig, schedulePreferenceFromCatalog, TaskScheduleDraftStore } from './scheduleConfig';

function makeModel(id: string, options: Partial<ProviderModelDescriptor> = {}): ProviderModelDescriptor {
  return {
    id,
    displayName: id,
    description: '',
    isDefault: false,
    supportedReasoningEfforts: ['low', 'medium', 'high'],
    defaultReasoningEffort: 'medium',
    ...options,
  };
}

function makeProvider(id: ProviderDescriptor['id'], options: {
  available?: boolean;
  scheduledConversations?: boolean;
  supportsPlan?: boolean;
  modes?: ('ask' | 'accept-edits' | 'auto' | 'full-access')[];
  defaultMode?: 'ask' | 'accept-edits' | 'auto' | 'full-access';
  models?: ProviderModelDescriptor[];
} = {}): ProviderDescriptor {
  return {
    id,
    displayName: id,
    available: options.available ?? true,
    profiles: ['default'],
    models: options.models ?? [makeModel(`${id}-default`, { isDefault: true })],
    capabilities: {
      nativeResume: true,
      cancel: true,
      permissions: true,
      toolEvents: true,
      nativeSkills: true,
      nativeMcp: false,
      managedMcp: false,
      modelSelection: true,
      backendQueue: true,
      scheduledConversations: options.scheduledConversations ?? true,
      permissionConfig: {
        modes: options.modes ?? ['ask', 'auto'],
        defaultMode: options.defaultMode ?? 'ask',
        supportsPlan: options.supportsPlan ?? false,
      },
    },
  };
}

test('resolveScheduleAgentConfig prioritizes active conversation, then workspace recent, then backend recent', () => {
  const providers = [
    makeProvider('claude-code', { supportsPlan: true, modes: ['ask', 'auto'], defaultMode: 'ask' }),
    makeProvider('codex', { supportsPlan: true, modes: ['ask', 'auto'], defaultMode: 'ask' }),
  ];
  const conversations = [
    { id: 'c-other-ws', workspaceId: 'ws-2', backendId: 'b1', provider: 'codex', updatedAt: 500 },
    { id: 'c-ws', workspaceId: 'ws-1', backendId: 'b1', provider: 'claude-code', updatedAt: 200 },
    { id: 'c-active', workspaceId: 'ws-2', backendId: 'b1', provider: 'codex', model: 'codex-default', reasoningEffort: 'high', permissionMode: 'auto' as const, mode: 'plan' as const, updatedAt: 100 },
  ];

  // Active conversation wins with its model, effort, permission, and mode.
  expect(resolveScheduleAgentConfig({
    backendConnectionId: 'b1',
    workspaceId: 'ws-1',
    providers,
    conversations,
    activeConversationId: 'c-active',
  })).toEqual({
    provider: 'codex',
    providerProfile: 'default',
    model: 'codex-default',
    reasoningEffort: 'high',
    permissionMode: 'auto',
    mode: 'plan',
  });

  // Without active conversation, workspace recent beats backend recent.
  expect(resolveScheduleAgentConfig({
    backendConnectionId: 'b1',
    workspaceId: 'ws-1',
    providers,
    conversations,
    preferenceOf: (provider) => schedulePreferenceFromCatalog(
      provider === 'claude-code' ? { model: 'claude-code-default', reasoningEffort: 'low' } : undefined,
      provider === 'claude-code' ? { permissionMode: 'auto', workMode: 'plan' } : undefined,
    ),
  })).toEqual({
    provider: 'claude-code',
    providerProfile: 'default',
    model: 'claude-code-default',
    reasoningEffort: 'low',
    permissionMode: 'auto',
    mode: 'plan',
  });
});

test('resolveScheduleAgentConfig validates smart mode and providerOverride', () => {
  const providers = [
    makeProvider('claude-code', { supportsPlan: true, modes: ['ask', 'auto'] }),
    makeProvider('codex', { scheduledConversations: false }),
  ];

  expect(resolveScheduleAgentConfig({
    backendConnectionId: 'b1',
    providerOverride: 'codex',
    providers,
    conversations: [],
  })).toBeNull();

  expect(resolveScheduleAgentConfig({
    backendConnectionId: 'b1',
    providers,
    conversations: [{ id: 'c1', workspaceId: 'ws-1', backendId: 'b1', provider: 'claude-code', mode: 'smart', updatedAt: 100 }],
    activeConversationId: 'c1',
  })).toMatchObject({
    provider: 'claude-code',
    mode: 'smart',
  });
});

test('TaskScheduleDraftStore sets, reads, clears, and prunes stale/linked/deleted tasks', () => {
  const store = new TaskScheduleDraftStore();
  store.set('b1', 't1', { config: { provider: 'codex', mode: 'implement' }, prompt: 'Run audit' });
  store.set('b1', 't2', { config: { provider: 'claude-code', mode: 'plan' }, prompt: 'Draft plan' });
  store.set('b1', 't3', { config: { provider: 'codex', mode: 'implement' }, prompt: 'Deleted' });

  expect(store.get('b1', 't1')?.prompt).toBe('Run audit');
  expect(Object.keys(store.forBackend('b1'))).toEqual(['t1', 't2', 't3']);

  const tasks: KanbanTask[] = [
    { id: 't1', workspaceId: 'ws-1', title: 'One', status: 'planned', createdAt: 1, updatedAt: 1 },
    { id: 't2', workspaceId: 'ws-1', title: 'Two', status: 'planned', conversationId: 'conv-1', createdAt: 1, updatedAt: 1 },
    { id: 't3', workspaceId: 'ws-1', title: 'Three', status: 'planned', deletedAt: 5, createdAt: 1, updatedAt: 5 },
  ];
  store.prune('b1', tasks);

  expect(Object.keys(store.forBackend('b1'))).toEqual(['t1']);
  store.clear('b1', 't1');
  expect(store.forBackend('b1')).toEqual({});
});
