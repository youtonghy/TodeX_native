import { Platform } from 'react-native';
import { applyConversationRuntimeEvents, createConversationRuntime, type ConversationRuntime } from '@todex/protocol/conversationRuntime';
import type { SshHost } from '@todex/protocol/ssh';
import type { KanbanTask, WorkspaceRecord } from '@todex/protocol/todex';
import type { UsageRecord } from '@todex/protocol/mobileParity';
import type { ConversationEvent, ConversationManifest, ProviderCapabilities, ProviderDescriptor, ProviderModelDescriptor } from '@todex/protocol/v2';
import { backends, type BackendProfile } from '../session/backends';
import { openChatSessions, type ChatSession } from '../session/chat';
import { NONE_WORKSPACE_ID, type BackendConversations, type ConversationItem, type WorkspaceItem } from '../session/conversations';
import type { LinkStatus } from '../session/link';
import { links } from '../session/links';
import { sidebarTree } from '../session/sidebar';
import { conversationList, kanbanTasks, modelCatalog, sshHosts, sshTerminalList, usageLog } from '../session';

const DEMO_BACKEND_ID = 'demo-mac';
const DEMO_STORAGE_KEY = 'todex.demo';

const CAPABILITIES: ProviderCapabilities = {
  nativeResume: true,
  cancel: true,
  permissions: true,
  toolEvents: true,
  nativeSkills: true,
  nativeMcp: true,
  managedMcp: true,
  modelSelection: true,
  imageInput: true,
  streaming: true,
  structuredOutput: true,
  interjection: true,
  steering: true,
  liveConfiguration: true,
  followUpQueue: true,
  backendQueue: true,
  backendQueueControl: true,
  scheduledConversations: true,
  permissionConfig: {
    modes: ['ask', 'accept-edits', 'auto', 'full-access'],
    defaultMode: 'auto',
    supportsPlan: true,
  },
};

const CLAUDE_MODELS: ProviderModelDescriptor[] = [
  {
    id: 'claude-sonnet-4-5',
    displayName: 'Claude Sonnet 4.5',
    description: 'Balanced speed and coding quality',
    isDefault: true,
    supportedReasoningEfforts: ['low', 'medium', 'high'],
    defaultReasoningEffort: 'medium',
    contextWindow: 200_000,
    imageInput: true,
    family: 'claude',
  },
  {
    id: 'claude-opus-4-6',
    displayName: 'Claude Opus 4.6',
    description: 'Deep architecture and complex refactoring',
    isDefault: false,
    supportedReasoningEfforts: ['medium', 'high', 'max'],
    defaultReasoningEffort: 'high',
    contextWindow: 200_000,
    imageInput: true,
    family: 'claude',
  },
];

const CODEX_MODELS: ProviderModelDescriptor[] = [
  {
    id: 'gpt-5.2-codex',
    displayName: 'GPT-5.2 Codex',
    description: 'High-throughput coding agent',
    isDefault: true,
    supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
    defaultReasoningEffort: 'high',
    contextWindow: 256_000,
    imageInput: true,
    family: 'gpt',
  },
];

const DEMO_PROVIDERS: ProviderDescriptor[] = [
  {
    id: 'claude-code',
    displayName: 'Claude Code',
    available: true,
    profiles: ['default'],
    capabilities: CAPABILITIES,
    models: CLAUDE_MODELS,
  },
  {
    id: 'codex',
    displayName: 'Codex CLI',
    available: true,
    profiles: ['default'],
    capabilities: CAPABILITIES,
    models: CODEX_MODELS,
  },
  {
    id: 'antigravity',
    displayName: 'Antigravity',
    available: true,
    profiles: ['default'],
    capabilities: CAPABILITIES,
    models: CLAUDE_MODELS,
  },
];

const DEMO_LINK_STATUS: LinkStatus = {
  phase: 'open',
  error: '',
  code: '',
  needsRepair: false,
  version: {
    name: 'todex-agentd',
    version: '0.18.4',
    workspaceRoot: '/Volumes/BIGDISK/github/TodeX',
    historyEncryption: 1,
    deployment: 'host',
    pathMappings: [],
  },
  providers: DEMO_PROVIDERS,
  epoch: 1,
  retryAt: 0,
};

function makeWorkspaceRecord(id: string, name: string, path: string, now: number, extra: Partial<WorkspaceRecord> = {}): WorkspaceRecord {
  return {
    id,
    name,
    path,
    sessionId: `sess-${id}`,
    tenantId: 'local',
    threadId: `thread-${id}`,
    model: 'claude-sonnet-4-5',
    approvalPolicy: 'on-request',
    sandboxMode: 'workspace-write',
    createdAt: now - 86_400_000 * 7,
    updatedAt: now - 300_000,
    ...extra,
  };
}

function makeManifest(id: string, workspaceId: string, workspacePath: string, title: string, provider: ConversationManifest['provider'], status: string, lastSequence: number, updatedAtMs: number): ConversationManifest {
  return {
    schemaVersion: 3,
    id,
    provider,
    ownerId: 'demo-device',
    workspace: workspacePath,
    workspaceId: workspaceId === NONE_WORKSPACE_ID ? undefined : workspaceId,
    title,
    status,
    lastSequence,
    createdAt: new Date(updatedAtMs - 3_600_000).toISOString(),
    updatedAt: new Date(updatedAtMs).toISOString(),
  };
}

function makeEvent(conversationId: string, sequence: number, timeOffsetMs: number, baseMs: number, type: string, payload: Record<string, unknown>): ConversationEvent {
  return {
    schemaVersion: 2,
    eventId: `demo-evt-${conversationId}-${sequence}`,
    conversationId,
    sequence,
    time: new Date(baseMs + timeOffsetMs).toISOString(),
    type,
    payload,
  };
}

function buildDemoRuntime(conversationId: string, workspaceId: string, now: number): ConversationRuntime {
  const base = now - 600_000;
  const replyMarkdown = [
    '已完成 **BoardUI** 视觉风格的全量迁移梳理，以下为核心映射摘要：',
    '',
    '- 使用 `bg-background-full` 作为全局画布底色，列表与分组容器采用无边框 `bg-background-secondary-default`',
    '- 顶部栏、侧边栏导航项与聊天输入框使用统一 `accent-500 -> accent-600` 强调渐变与精细胶囊控件',
    '- 看板列、首页指标瓦片及设置行全面移除厚重线框，改为层次柔和的阴影与 `separator-border` 分隔',
    '',
    '```tsx',
    'export function PanelSurface({ children }: { children: ReactNode }) {',
    '  return (',
    '    <View className="rounded-2-5xl bg-background-secondary-default p-4">',
    '      {children}',
    '    </View>',
    '  );',
    '}',
    '```',
    '',
    '| 区域 | 迁移前 (gluestack) | 迁移后 (BoardUI) |',
    '| --- | --- | --- |',
    '| 页面底色 | bg-background | bg-background-full |',
    '| 分组卡片 | border-border bg-card | bg-background-secondary-default |',
    '| 激活导航 | bg-accent 扁平高亮 | accent-500 -> accent-600 渐变 |',
  ].join('\n');

  const events: ConversationEvent[] = [
    makeEvent(conversationId, 1, 0, base, 'turn.started', { turnId: 'turn-1' }),
    makeEvent(conversationId, 2, 1_000, base, 'message.created', {
      role: 'user',
      turnId: 'turn-1',
      content: '请把 TodeX_native 的所有页面、卡片、导航栏、看板和聊天界面完整迁移到桌面端 BoardUI 设计系统，并在浏览器里逐页验证。',
    }),
    makeEvent(conversationId, 3, 2_500, base, 'tool.started', {
      turnId: 'turn-1',
      toolCallId: 'tool-1',
      tool: 'Read',
      content: '读取 global.css 与 desktop BoardUI theme tokens',
    }),
    makeEvent(conversationId, 4, 4_000, base, 'tool.completed', {
      turnId: 'turn-1',
      toolCallId: 'tool-1',
      tool: 'Read',
      content: '已对齐 --background-full / --accent-600 / --separator-border 语义令牌',
    }),
    makeEvent(conversationId, 5, 6_000, base, 'tool.started', {
      turnId: 'turn-1',
      toolCallId: 'tool-2',
      tool: 'Edit',
      content: '更新 DashboardSidebar、Home StatTile、ProjectBoard 与 ChatComposer',
    }),
    makeEvent(conversationId, 6, 8_500, base, 'tool.completed', {
      turnId: 'turn-1',
      toolCallId: 'tool-2',
      tool: 'Edit',
      content: '已完成 28 个组件与页面级样式重构',
    }),
    makeEvent(conversationId, 7, 11_000, base, 'message.completed', {
      role: 'assistant',
      turnId: 'turn-1',
      content: replyMarkdown,
    }),
    makeEvent(conversationId, 8, 12_000, base, 'turn.completed', { turnId: 'turn-1' }),
    makeEvent(conversationId, 9, 15_000, base, 'turn.started', { turnId: 'turn-2' }),
    makeEvent(conversationId, 10, 16_000, base, 'tool.started', {
      turnId: 'turn-2',
      toolCallId: 'tool-3',
      tool: 'Bash',
      content: 'pnpm verify && git status -sb',
    }),
    makeEvent(conversationId, 11, 17_000, base, 'permission.requested', {
      turnId: 'turn-2',
      permissionId: 'perm-demo-1',
      requestId: 'perm-demo-1',
      tool: 'Bash',
      command: 'pnpm verify && git status -sb',
      cwd: '/Volumes/BIGDISK/github/TodeX/TodeX_native',
      description: '在工作树内执行 Expo 多平台构建校验并检查分支状态',
      details: {
        tool_name: 'Bash',
        command: 'pnpm verify && git status -sb',
        cwd: '/Volumes/BIGDISK/github/TodeX/TodeX_native',
        description: '在工作树内执行 Expo 多平台构建校验并检查分支状态',
      },
      options: [
        { optionId: 'allow', name: '允许本次执行', kind: 'allow_once' },
        { optionId: 'allow_always', name: '始终允许此类检查', kind: 'allow_always' },
        { optionId: 'deny', name: '拒绝', kind: 'reject_once' },
      ],
    }),
  ];

  const baseRuntime = createConversationRuntime(conversationId, workspaceId, 0);
  const { state } = applyConversationRuntimeEvents(baseRuntime, events);
  return {
    ...state,
    status: 'waitingPermission',
    contextUsage: {
      usedTokens: 48_200,
      inputTokens: 32_400,
      outputTokens: 15_800,
      cachedInputTokens: 18_200,
      cacheWriteTokens: 4_100,
      contextWindow: 200_000,
      model: 'claude-sonnet-4-5',
      updatedAt: now,
    },
  };
}

let activeSubscription = false;

export function maybeSeedDemo(): void {
  if (!__DEV__ || Platform.OS !== 'web' || typeof window === 'undefined') return;

  const param = new URLSearchParams(window.location.search).get('demo');
  if (param === '0') {
    window.sessionStorage.removeItem(DEMO_STORAGE_KEY);
    if (backends.state.get().profiles.some((profile) => profile.id === DEMO_BACKEND_ID)) {
      backends.state.set((current) => ({
        ...current,
        profiles: current.profiles.filter((profile) => profile.id !== DEMO_BACKEND_ID),
      }));
    }
    return;
  }
  if (param === '1') {
    window.sessionStorage.setItem(DEMO_STORAGE_KEY, '1');
  }
  if (window.sessionStorage.getItem(DEMO_STORAGE_KEY) !== '1') return;

  const now = Date.now();
  const demoProfile: BackendProfile = {
    id: DEMO_BACKEND_ID,
    name: 'Mac Studio (M3 Ultra)',
    serverUrl: 'https://mac-studio.local:7345',
    authToken: 'demo-token',
    tenantId: 'local',
    deviceSecret: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    encryptionProtocol: 'x25519',
    encryptionPublicKey: 'demo-pubkey',
    transportVerified: true,
    createdAt: now - 86_400_000 * 14,
    updatedAt: now,
    labelColor: '#2563eb',
  };

  const workspaces: WorkspaceItem[] = [
    {
      backendId: DEMO_BACKEND_ID,
      id: NONE_WORKSPACE_ID,
      name: '',
      path: '',
      sortOrder: -1,
      createdAt: 0,
      record: null,
    },
    {
      backendId: DEMO_BACKEND_ID,
      id: 'ws-native',
      name: 'TodeX_native',
      path: '/Volumes/BIGDISK/github/TodeX/TodeX_native',
      sortOrder: 0,
      createdAt: now - 86_400_000 * 10,
      record: makeWorkspaceRecord('ws-native', 'TodeX_native', '/Volumes/BIGDISK/github/TodeX/TodeX_native', now, {
        groupId: 'grp-client',
        groupName: 'Clients',
        tags: ['mobile', 'ui'],
      }),
    },
    {
      backendId: DEMO_BACKEND_ID,
      id: 'ws-desktop',
      name: 'TodeX_desktop',
      path: '/Volumes/BIGDISK/github/TodeX/TodeX_desktop',
      sortOrder: 1,
      createdAt: now - 86_400_000 * 9,
      record: makeWorkspaceRecord('ws-desktop', 'TodeX_desktop', '/Volumes/BIGDISK/github/TodeX/TodeX_desktop', now, {
        groupId: 'grp-client',
        groupName: 'Clients',
        tags: ['desktop', 'ui'],
      }),
    },
    {
      backendId: DEMO_BACKEND_ID,
      id: 'ws-proto',
      name: 'TodeX_protocol',
      path: '/Volumes/BIGDISK/github/TodeX/TodeX_protocol',
      sortOrder: 2,
      createdAt: now - 86_400_000 * 8,
      record: makeWorkspaceRecord('ws-proto', 'TodeX_protocol', '/Volumes/BIGDISK/github/TodeX/TodeX_protocol', now, {
        tags: ['shared'],
      }),
    },
  ];

  const conversations: ConversationItem[] = [
    {
      backendId: DEMO_BACKEND_ID,
      id: 'conv-waiting',
      workspaceId: 'ws-native',
      title: 'BoardUI 全量视觉组件迁移与核对',
      provider: 'claude-code',
      status: 'waiting_permission',
      lastSequence: 11,
      createdAt: now - 1_800_000,
      updatedAt: now - 45_000,
      legacyPlaintext: false,
      ephemeral: false,
      manifest: makeManifest('conv-waiting', 'ws-native', '/Volumes/BIGDISK/github/TodeX/TodeX_native', 'BoardUI 全量视觉组件迁移与核对', 'claude-code', 'waiting_permission', 11, now - 45_000),
    },
    {
      backendId: DEMO_BACKEND_ID,
      id: 'conv-running',
      workspaceId: 'ws-native',
      title: 'Uniwind Tailwind v4 令牌与暗色主题同步',
      provider: 'codex',
      status: 'running',
      lastSequence: 12,
      createdAt: now - 3_600_000,
      updatedAt: now - 120_000,
      legacyPlaintext: false,
      ephemeral: false,
      manifest: makeManifest('conv-running', 'ws-native', '/Volumes/BIGDISK/github/TodeX/TodeX_native', 'Uniwind Tailwind v4 令牌与暗色主题同步', 'codex', 'running', 12, now - 120_000),
    },
    {
      backendId: DEMO_BACKEND_ID,
      id: 'conv-done',
      workspaceId: 'ws-desktop',
      title: '对齐 DashboardSidebar 与 ProjectBoard 卡片样式',
      provider: 'claude-code',
      status: 'idle',
      lastSequence: 24,
      createdAt: now - 7_200_000,
      updatedAt: now - 900_000,
      legacyPlaintext: false,
      ephemeral: false,
      manifest: makeManifest('conv-done', 'ws-desktop', '/Volumes/BIGDISK/github/TodeX/TodeX_desktop', '对齐 DashboardSidebar 与 ProjectBoard 卡片样式', 'claude-code', 'idle', 24, now - 900_000),
    },
    {
      backendId: DEMO_BACKEND_ID,
      id: 'conv-failed',
      workspaceId: 'ws-proto',
      title: '修复 WebSocket 加密帧重连超时检测',
      provider: 'codex',
      status: 'failed',
      lastSequence: 9,
      createdAt: now - 14_400_000,
      updatedAt: now - 3_000_000,
      legacyPlaintext: false,
      ephemeral: false,
      manifest: makeManifest('conv-failed', 'ws-proto', '/Volumes/BIGDISK/github/TodeX/TodeX_protocol', '修复 WebSocket 加密帧重连超时检测', 'codex', 'failed', 9, now - 3_000_000),
    },
  ];

  const demoConversationData: BackendConversations = {
    workspaces,
    conversations,
    loading: false,
    error: '',
    loadedAt: now,
  };

  const demoTasks: KanbanTask[] = [
    {
      id: 'task-1',
      workspaceId: 'ws-native',
      title: '完成 BoardUI 导航栏、首页与聊天工作台视觉迁移',
      description: '替换所有 gluestack 残余样式，校验无边框二级容器与渐变强调状态在暗/亮色下的对比度。',
      status: 'in-progress',
      priority: 'urgent',
      dueDate: '2026-11-20',
      conversationId: 'conv-waiting',
      conversationIds: ['conv-waiting'],
      sortOrder: 0,
      createdAt: now - 86_400_000 * 3,
      updatedAt: now - 300_000,
    },
    {
      id: 'task-1-sub-1',
      workspaceId: 'ws-native',
      parentId: 'task-1',
      title: '升级 ChatComposer、ProcessDisclosure 与 Markdown 表格样式',
      status: 'done',
      priority: 'high',
      sortOrder: 0,
      createdAt: now - 86_400_000 * 2,
      updatedAt: now - 900_000,
    },
    {
      id: 'task-1-sub-2',
      workspaceId: 'ws-native',
      parentId: 'task-1',
      title: '浏览器逐页截图走查桌面与移动端视口',
      status: 'in-progress',
      priority: 'medium',
      sortOrder: 1,
      createdAt: now - 86_400_000,
      updatedAt: now - 120_000,
    },
    {
      id: 'task-2',
      workspaceId: 'ws-native',
      title: '补全工作树多平台 bundle 校验与 Lint 门禁',
      description: '运行 pnpm typecheck、lint、test 与 expo export --platform all，确保零 gluestack-ui 包引用。',
      status: 'planned',
      priority: 'high',
      dueDate: '2026-11-22',
      sortOrder: 0,
      createdAt: now - 86_400_000 * 2,
      updatedAt: now - 600_000,
    },
    {
      id: 'task-3',
      workspaceId: 'ws-desktop',
      title: '同步 ProjectBoard 列头计数器与工作区标签胶囊',
      status: 'planned',
      priority: 'medium',
      sortOrder: 1,
      createdAt: now - 86_400_000 * 4,
      updatedAt: now - 3_600_000,
    },
    {
      id: 'task-4',
      workspaceId: 'ws-native',
      title: '迁移 src/components/ui 基础原语并移除 gluestack 依赖',
      status: 'done',
      priority: 'low',
      conversationId: 'conv-done',
      conversationIds: ['conv-done'],
      sortOrder: 0,
      createdAt: now - 86_400_000 * 5,
      updatedAt: now - 86_400_000,
    },
  ];

  const demoUsage: UsageRecord[] = [
    {
      id: 'usage-1',
      conversationId: 'conv-waiting',
      provider: 'claude-code',
      model: 'claude-sonnet-4-5',
      inputTokens: 32_400,
      outputTokens: 15_800,
      cachedInputTokens: 18_200,
      cacheWriteTokens: 4_100,
      totalTokens: 48_200,
      updatedAt: now - 60_000,
    },
    {
      id: 'usage-2',
      conversationId: 'conv-running',
      provider: 'codex',
      model: 'gpt-5.2-codex',
      inputTokens: 21_500,
      outputTokens: 9_400,
      cachedInputTokens: 11_000,
      cacheWriteTokens: 0,
      totalTokens: 30_900,
      updatedAt: now - 180_000,
    },
    {
      id: 'usage-3',
      conversationId: 'conv-done',
      provider: 'claude-code',
      model: 'claude-opus-4-6',
      inputTokens: 18_600,
      outputTokens: 7_900,
      cachedInputTokens: 9_200,
      cacheWriteTokens: 2_300,
      totalTokens: 26_500,
      updatedAt: now - 900_000,
    },
  ];

  const demoSshHosts: SshHost[] = [
    {
      alias: 'prod-gpu-cluster',
      source: 'managed',
      agentAccess: true,
      resolved: {
        hostName: '10.42.0.18',
        user: 'ubuntu',
        port: 22,
        identityFiles: ['~/.ssh/id_ed25519'],
      },
      managed: {
        alias: 'prod-gpu-cluster',
        hostName: '10.42.0.18',
        user: 'ubuntu',
        port: 22,
        authMethod: 'key',
      },
    },
    {
      alias: 'staging-edge',
      source: 'sshConfig',
      sourcePath: '~/.ssh/config',
      agentAccess: false,
      resolved: {
        hostName: 'staging.todex.internal',
        user: 'deploy',
        port: 2222,
        identityFiles: ['~/.ssh/id_ecdsa'],
      },
    },
  ];

  const ensureBackends = () => {
    const current = backends.state.get();
    if (!current.hydrated || !current.profiles.some((profile) => profile.id === DEMO_BACKEND_ID)) {
      backends.state.set({
        hydrated: true,
        profiles: [demoProfile, ...current.profiles.filter((profile) => profile.id !== DEMO_BACKEND_ID)],
      });
    }
  };

  const ensureLinkStatus = () => {
    const current = links.statuses.get()[DEMO_BACKEND_ID];
    if (!current || current.phase !== 'open' || current.providers.length === 0) {
      links.statuses.set((all) => ({ ...all, [DEMO_BACKEND_ID]: DEMO_LINK_STATUS }));
    }
  };

  const ensureConversations = () => {
    const current = conversationList.byBackend.get()[DEMO_BACKEND_ID];
    if (!current || current.loading || current.error || current.workspaces.length === 0) {
      conversationList.byBackend.set((all) => ({ ...all, [DEMO_BACKEND_ID]: demoConversationData }));
    }
  };

  const ensureSsh = () => {
    const current = sshHosts.byBackend.get()[DEMO_BACKEND_ID];
    if (!current || current.status !== 'ready' || current.hosts.length === 0) {
      sshHosts.byBackend.set((all) => ({
        ...all,
        [DEMO_BACKEND_ID]: { status: 'ready', hosts: demoSshHosts, localTerminal: true, error: '' },
      }));
    }
  };

  const ensureKanban = () => {
    const tasks = kanbanTasks.byBackend.get()[DEMO_BACKEND_ID];
    if (!tasks || tasks.length === 0) {
      kanbanTasks.byBackend.set((all) => ({ ...all, [DEMO_BACKEND_ID]: demoTasks }));
    }
    const sync = kanbanTasks.sync.get()[DEMO_BACKEND_ID];
    if (!sync || sync.error || !sync.timeZone) {
      kanbanTasks.sync.set((all) => ({
        ...all,
        [DEMO_BACKEND_ID]: {
          supported: true,
          timeZone: { name: 'Asia/Shanghai', offsetMinutes: 480 },
          error: '',
        },
      }));
    }
  };

  ensureBackends();
  ensureLinkStatus();
  modelCatalog.live.set((all) => ({
    ...all,
    [`${DEMO_BACKEND_ID}:claude-code`]: CLAUDE_MODELS,
    [`${DEMO_BACKEND_ID}:codex`]: CODEX_MODELS,
  }));
  ensureConversations();
  ensureKanban();
  usageLog.byBackend.set((all) => ({ ...all, [DEMO_BACKEND_ID]: demoUsage }));
  ensureSsh();
  sshTerminalList.byBackend.set((all) => ({
    ...all,
    [DEMO_BACKEND_ID]: [
      { id: 'term_ssh_prod_demo', host: 'prod-gpu-cluster', openedAt: now - 420_000 },
    ],
  }));
  sidebarTree.reveal(`${DEMO_BACKEND_ID}:ws-native`, []);
  sidebarTree.reveal(`${DEMO_BACKEND_ID}:ws-desktop`, []);

  const populateChatSession = (session: ChatSession) => {
    const current = session.state.get();
    if (!current.conversationId) return;
    if (!current.opening && !current.error && current.runtime && current.runtime.timeline.length > 0) return;
    const conv = conversations.find((item) => item.id === current.conversationId);
    const workspaceId = conv?.workspaceId ?? 'ws-native';
    session.state.set({
      conversationId: current.conversationId,
      runtime: buildDemoRuntime(current.conversationId, workspaceId, now),
      opening: false,
      hasEarlier: false,
      loadingEarlier: false,
      sending: false,
      error: '',
      readOnly: false,
      schedule: null,
    });
  };

  const trackedSessions = new WeakSet<ChatSession>();
  const attachSessions = (sessions: readonly ChatSession[]) => {
    for (const session of sessions) {
      if (trackedSessions.has(session)) continue;
      trackedSessions.add(session);
      populateChatSession(session);
      let fixingSession = false;
      session.state.subscribe(() => {
        if (fixingSession || window.sessionStorage.getItem(DEMO_STORAGE_KEY) !== '1') return;
        fixingSession = true;
        try {
          populateChatSession(session);
        } finally {
          fixingSession = false;
        }
      });
    }
  };

  if (!activeSubscription) {
    activeSubscription = true;
    let guard = false;
    const guardRun = (fn: () => void) => {
      if (guard || window.sessionStorage.getItem(DEMO_STORAGE_KEY) !== '1') return;
      guard = true;
      try {
        fn();
      } finally {
        guard = false;
      }
    };
    backends.state.subscribe(() => guardRun(ensureBackends));
    links.statuses.subscribe(() => guardRun(ensureLinkStatus));
    conversationList.byBackend.subscribe(() => guardRun(ensureConversations));
    kanbanTasks.sync.subscribe(() => guardRun(ensureKanban));
    sshHosts.byBackend.subscribe(() => guardRun(ensureSsh));
    openChatSessions.subscribe(() => {
      if (window.sessionStorage.getItem(DEMO_STORAGE_KEY) !== '1') return;
      attachSessions(openChatSessions.get());
    });
    attachSessions(openChatSessions.get());
  }
}
