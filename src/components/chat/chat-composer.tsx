import { formatCustomAgentMention } from '@todex/protocol/referenceMenu';
import { pastedTextDisposition } from '@todex/protocol/promptUploads';
import type { PermissionMode, ProviderKind, WorkMode } from '@todex/protocol/v2';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { router } from 'expo-router';
import { Pressable, View, type ViewInstance } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useT, type MessageKey } from '../../i18n';
import { pastedImageFiles, pickFiles, pickPhotos, readClipboard, textSource, type ClipboardContent } from '../../platform/attachments';
import { commandCatalog, conversationActions, conversationList, historyKeys, kanbanTasks, modelCatalog, sentAttachments } from '../../session';
import { conversationTitleFrom, promptFields, type ChatSession } from '../../session/chat';
import { appendDraftText, composerDrafts, composerMemory, newDraftTarget } from '../../session/composerDrafts';
import { clientSlashCommands, promptSkills, type SelectedSkill } from '../../session/composerSuggestions';
import { lastReplyText, piTodexCommands, planSlashCommand, todexSlashCommands } from '../../session/slashCommands';
import { workbenchScopeFor, workbenchTabs } from '../../session/workbenchTabs';
import { NONE_WORKSPACE_ID } from '../../session/conversations';
import type { ConversationItem } from '../../session/conversations';
import { links } from '../../session/links';
import { conversationFileName, exportConversationMarkdown } from '../../session/referenceSources';
import { displayedEffort, effortLabel } from '../../session/models';
import { mergeSmartSkill, SMART_EXECUTE_PERMISSION, smartWorkMode } from '../../session/smartWorkMode';
import { useStore } from '../../session/store';
import { ComposerAttachments, MAX_COMPOSER_ATTACHMENTS, insertion, type AttachmentSource } from '../../session/uploads';
import { useLinkStatus } from '../../session/useLinks';
import { preferences, useFeatureEnabled } from '../../session/preferences';
import { activeSchedule, defaultScheduleTime, formatScheduleTime, supportsScheduledConversations } from '../../session/schedules';
import { providerPrivateMode, sendPrivateMessage } from '../../session/privateConversations';
import { ScheduleTimeDialog } from '../schedule/schedule-bar';
import { useOpenDetail } from '../layout/use-open-detail';
import { Icon } from '../icon';
import { SendWheel, type SendWheelAnchor, type SendWheelItem } from './send-wheel';
import { useNotify } from '../notify';
import { useThemeColors } from '../use-theme-colors';
import { Composer } from './composer';
import { ContextMeter } from './context-meter';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { ComposerControl, type AttachKind } from './composer-controls';
import { ComposerOptionSheet, type ComposerSheetOption } from './composer-option-sheet';
import { ComposerSuggestions } from './composer-suggestions';
import { effortColors } from './effort-slider';
import { ModelSheet } from './model-sheet';
import { useComposerSuggestions } from './use-composer-suggestions';
import { usePromptOptions } from './use-prompt-options';
import { Text } from '../text';
import { AttachmentPreviewSheet, type PreviewAttachment } from './attachment-preview';
import { CustomAgentSheet } from './custom-agent-sheet';
import { ChatQuoteContext } from './quote-sheet';
import { VoiceInputButton } from './voice-input-button';
import { canApplyPluginDraft } from '../../session/piExtension';
import { transcriptSeparator, useVoiceInput, useVoiceServiceOn, voiceInputSupported } from '../../session/voiceInput';

/** Where the chat's quote action hands a quote to its composer; `false` when it was refused. */
export type QuoteTarget = MutableRefObject<((text: string, messageId: string) => boolean) | null>;
/** Where the Pi extension panel puts the draft an extension offered (its "Replace draft"). */
export type DraftReplaceTarget = MutableRefObject<((text: string) => void) | null>;

const PERMISSION_LABELS: Record<PermissionMode, MessageKey> = {
  ask: 'chat.permissionAsk',
  'accept-edits': 'chat.permissionAcceptEdits',
  auto: 'chat.permissionAuto',
  'full-access': 'chat.permissionFullAccess',
};
const WORK_MODE_LABELS: Record<WorkMode, MessageKey> = { implement: 'chat.modeImplement', plan: 'chat.modePlan' };

function permissionIcon(mode: PermissionMode | null | undefined, forSheet = false): {
  name: 'shield-outline' | 'shield-checkmark' | 'shield-checkmark-outline';
  colorClass: string;
} {
  if (mode === 'full-access') return { name: 'shield-checkmark', colorClass: 'text-warning' };
  if (mode === 'auto') return { name: 'shield-checkmark-outline', colorClass: 'text-primary' };
  if (mode === 'accept-edits') return { name: 'shield-checkmark-outline', colorClass: 'text-foreground' };
  return { name: 'shield-outline', colorClass: forSheet ? 'text-foreground' : 'text-muted' };
}

function workModeIcon(mode: WorkMode | 'smart', forSheet = false): {
  name: 'code-slash-outline' | 'list-outline' | 'sparkles-outline';
  colorClass: string;
} {
  if (mode === 'smart') return { name: 'sparkles-outline', colorClass: 'text-primary' };
  if (mode === 'plan') return { name: 'list-outline', colorClass: forSheet ? 'text-foreground' : 'text-primary' };
  return { name: 'code-slash-outline', colorClass: forSheet ? 'text-foreground' : 'text-muted' };
}

/** Remembered text, then text handed over since, as the Files tab appends it to an open composer. */
/**
 * The conversation's composer: text, attachments, and the agent, model,
 * permission and work mode of the next prompt (the desktop's ChatPanel
 * composer). Model and modes are remembered per backend and agent; the
 * agent can change only on a draft (`onProviderChange`). `/`, `@` and `#`
 * open the desktop's suggestion menus (`useComposerSuggestions`); skills
 * picked there go with the next prompt as chips.
 */
export const ChatComposer = memo(function ChatComposer({ session, backendId, provider, workspacePath, workspaceId, draftKey, onProviderChange, onPrivateSent, onFork, onShowWorkbench, running, stopping = false, canStopBackground = false, onStopBackground, stoppingBackground = false, disabled, quoteTargetRef, draftReplaceRef }: {
  session: ChatSession;
  backendId: string;
  provider: ProviderKind;
  /** Where `@` searches and catalogs are read; empty for a conversation without a workspace. */
  workspacePath: string;
  workspaceId: string;
  /** What a draft's unsent text is kept under; the workspace's new-conversation draft by default (a side chat has its own). */
  draftKey?: string;
  onProviderChange?: (provider: ProviderKind) => void;
  /** Shows the private conversation a private send started; without it the send wheel offers no private send. */
  onPrivateSent?: (conversationId: string) => void;
  /** Shows the fork `/fork` made; without it `/fork` is not offered. */
  onFork?: (conversationId: string) => void;
  /** Brings the workbench into view after `/diff` selects its Git diff tab. */
  onShowWorkbench?: () => void;
  running: boolean;
  stopping?: boolean;
  canStopBackground?: boolean;
  onStopBackground?: () => void;
  stoppingBackground?: boolean;
  disabled: boolean;
  /** Takes quotes from the chat's replies (the desktop's "Add to conversation"). */
  quoteTargetRef?: QuoteTarget;
  /** Takes a Pi extension's draft once the user chose to replace the text with it. */
  draftReplaceRef?: DraftReplaceTarget;
}) {
  const t = useT();
  const notify = useNotify();
  const [foregroundColor, mutedColor] = useThemeColors(['foreground', 'muted']);
  // Only what the composer shows: the runtime changes with every applied
  // event, and reading it here re-rendered the composer for each of them.
  const conversationId = useStore(session.state, (state) => state.conversationId);
  const sending = useStore(session.state, (state) => state.sending);
  // A send whose outcome is not confirmed yet locks the composer with its draft (the desktop's `executionUnknown`).
  const unconfirmed = useStore(session.state, (state) => state.submission?.phase === 'unknown');
  const schedule = useStore(session.state, (state) => state.schedule);
  // Settings → Features turns scheduled send off; schedules already set keep running.
  const scheduleFeature = useFeatureEnabled('scheduledConversations');
  const timeZoneName = useStore(kanbanTasks.sync, (all) => all[backendId]?.timeZone?.name);
  const [schedulingSend, setSchedulingSend] = useState(false);
  // How the next message goes, set on the send wheel and applied by sending (the desktop's `composerSendModes`).
  const [sendMode, setSendMode] = useState<{ kind: 'schedule'; at: Date } | { kind: 'private' } | null>(null);
  const [wheel, setWheel] = useState<SendWheelAnchor | null>(null);
  const sendRef = useRef<ViewInstance>(null);
  const link = useLinkStatus(backendId);
  // What this composer held when it was last closed, then text another
  // screen left for it (a plan task's prompt, a file added from the Files tab), taken once.
  const draftTarget = draftKey ?? newDraftTarget(workspaceId);
  const [remembered] = useState(() => composerMemory.get(backendId, conversationId || draftTarget));
  const [handed] = useState(() => composerDrafts.take(backendId, conversationId || draftTarget));
  const requestedSchedule = useRef(Boolean(handed?.schedule));
  const [text, setText] = useState(() => appendDraftText(remembered?.text ?? '', handed?.text ?? '', handed?.line));
  const createdId = conversationId;
  useEffect(() => {
    if (createdId) handed?.onCreated?.(createdId);
  }, [createdId, handed]);
  // References added from elsewhere while the composer is open (the Files tab's "add to conversation").
  useEffect(() => {
    if (!createdId) return;
    return composerDrafts.listen(backendId, createdId, (added, line) => setText((current) => appendDraftText(current, added, line)));
  }, [backendId, createdId]);
  const [pickingModel, setPickingModel] = useState(false);
  const [sheetKind, setSheetKind] = useState<'agent' | 'permission' | 'workMode' | 'attach'>('agent');
  const [sheetOpen, setSheetOpen] = useState(false);
  const openSheet = (kind: 'agent' | 'permission' | 'workMode' | 'attach') => {
    setSheetKind(kind);
    setSheetOpen(true);
  };
  const [contextOpen, setContextOpen] = useState(false);
  const [attachments] = useState(() => remembered?.attachments ?? new ComposerAttachments(
    () => links.link(backendId)?.api() ?? null,
    // A private conversation's attachments go to its private folder on the backend.
    () => {
      const id = session.state.get().conversationId;
      return id && conversationList.find(backendId, id)?.ephemeral ? id : undefined;
    },
  ));
  const items = useStore(attachments.items);
  const chatActions = useContext(ChatQuoteContext);
  // A quote becomes a reference attachment (the desktop's `chat.quoteName` reference, without its draft token).
  useEffect(() => {
    if (!quoteTargetRef) return;
    quoteTargetRef.current = (quoted, messageId) => {
      const refused = attachments.addReference(t('chat.quoteName'), quoted, messageId);
      if (refused) {
        notify({ status: 'warning', title: refused });
        return false;
      }
      notify({ status: 'success', title: t('chat.quoteAdded') });
      return true;
    };
    return () => { quoteTargetRef.current = null; };
  }, [quoteTargetRef, attachments, notify, t]);
  // The attachment whose preview is open (the desktop's `ComposerAttachmentPreview`).
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewItem = previewId ? items.find((item) => item.id === previewId) : undefined;
  const preview = useMemo((): PreviewAttachment | null => {
    if (!previewItem) return null;
    const { id, kind, name, mimeType, sizeBytes, previewUri, textContent, uploaded } = previewItem;
    return {
      id, kind, name, mimeType, sizeBytes,
      ...(uploaded ? { location: uploaded.path } : {}),
      ...(kind === 'image' ? (previewUri ? { content: { imageUri: previewUri } } : {})
        : kind === 'reference' ? { content: { text: textContent ?? '' } }
          : { load: () => attachments.readText(id).then((text) => (text === null ? null : { text })) }),
    };
  }, [previewItem, attachments]);
  const previewMessage = previewItem?.kind === 'reference' ? previewItem.messageId : undefined;
  // The caret as the input reports it; `moveCaret` sets it once after an insertion.
  const [caret, setCaret] = useState({ start: 0, end: 0 });
  const [moveCaret, setMoveCaret] = useState<{ start: number; end: number }>();

  // A Pi extension's editor text (the desktop's `runtimeUpdateRef` and
  // `handlePluginDraft`): it fills an empty composer by itself; otherwise the
  // panel above offers it, and "Replace draft" comes here.
  const editorRequest = useStore(session.state, (state) => state.editorRequest);
  const textRef = useRef(text);
  useEffect(() => { textRef.current = text; }, [text]);
  useEffect(() => {
    const putDraft = (next: string) => {
      setText(next);
      setCaret({ start: next.length, end: next.length });
      setMoveCaret({ start: next.length, end: next.length });
    };
    if (draftReplaceRef) draftReplaceRef.current = putDraft;
    if (editorRequest && canApplyPluginDraft(textRef.current)) {
      const next = session.settleEditorRequest(editorRequest, true);
      if (next !== null) putDraft(next);
    }
    return () => { if (draftReplaceRef) draftReplaceRef.current = null; };
  }, [session, editorRequest, draftReplaceRef]);

  const replaceText = (next: string, cursor: number) => {
    setText(next);
    setCaret({ start: cursor, end: cursor });
    setMoveCaret({ start: cursor, end: cursor });
  };

  /** `@chat:` attaches the picked conversation as a Markdown file (the desktop's `attachConversationMention`). */
  const attachConversation = (item: ConversationItem) => {
    if (items.length >= MAX_COMPOSER_ATTACHMENTS) {
      notify({ status: 'warning', title: t('chat.maxAttachments', { max: MAX_COMPOSER_ATTACHMENTS }) });
      return;
    }
    void (async () => {
      try {
        const api = links.link(backendId)?.api();
        if (!api) throw new Error(t('chat.chatMentionFailed'));
        const markdown = await exportConversationMarkdown(api, await historyKeys.decryptor(backendId), item);
        addSources([textSource(conversationFileName(item.title || t('chat.newConversation')), markdown)]);
      } catch (error) {
        notify({ status: 'danger', title: t('chat.chatMentionFailed'), description: error instanceof Error ? error.message : String(error) });
      }
    })();
  };

  // The conversation's privacy and the agent's capabilities gate the app's own slash commands.
  const ephemeral = useStore(conversationList.byBackend, (all) => (conversationId ? all[backendId]?.conversations.find((entry) => entry.id === conversationId)?.ephemeral === true : false));
  const canScheduleDraft = !ephemeral && scheduleFeature && supportsScheduledConversations(link.providers, provider) && !activeSchedule(schedule);
  useEffect(() => {
    if (!requestedSchedule.current || !canScheduleDraft) return;
    requestedSchedule.current = false;
    setSchedulingSend(true);
  }, [canScheduleDraft]);
  const capabilities = link.providers.find((item) => item.id === provider)?.capabilities;
  const controlActions = capabilities?.controlActions ?? [];
  const canCompact = conversationId ? clientSlashCommands(capabilities, provider, ephemeral).some((command) => command.name === 'compact') : false;
  // The `/` menu as the desktop's: Pi lists its session's catalog and `/todex …`; other agents
  // their catalog, else TodeX's own commands, after the app's `/compact` and `/goal`.
  const clientCommands = conversationId && provider !== 'pi' ? clientSlashCommands(capabilities, provider, ephemeral) : [];
  const fallbackCommands = provider === 'pi' ? [] : todexSlashCommands({
    conversation: Boolean(conversationId),
    workspace: Boolean(workspacePath),
    canFork: Boolean(onFork) && !ephemeral && controlActions.includes('fork'),
  });
  const trailingCommands = provider === 'pi' ? piTodexCommands() : [];
  const openDetail = useOpenDetail();
  const [customAgentOpen, setCustomAgentOpen] = useState(false);
  const customAgentInsertRef = useRef<((mentionText: string) => void) | null>(null);
  const [skills, setSkills] = useState<SelectedSkill[]>(() => [...(remembered?.skills ?? [])]);

  const menu = useComposerSuggestions({
    clientCommands,
    fallbackCommands,
    trailingCommands,
    text,
    caret: Math.min(caret.end, text.length),
    backendId,
    provider,
    workspacePath,
    workspaceId,
    conversationId: conversationId || undefined,
    skills,
    onSkillsChange: setSkills,
    replaceText,
    attachConversation,
    onCustomAgent: (insert) => {
      customAgentInsertRef.current = insert;
      setCustomAgentOpen(true);
    },
  });

  const targetId = conversationId || draftTarget;
  const targetIdRef = useRef(targetId);
  useEffect(() => { targetIdRef.current = targetId; }, [targetId]);
  const voiceApi = useCallback(() => links.link(backendId)?.api() ?? null, [backendId]);
  const voiceBackendReady = link.phase === 'open' && link.version?.transcription === 1;
  const voiceServiceOn = useVoiceServiceOn(backendId, voiceBackendReady, voiceApi);
  const showVoice = voiceInputSupported() && voiceServiceOn;
  const onVoiceTranscript = useCallback((to: string, spoken: string) => {
    const trimmed = spoken.trim();
    if (!trimmed) return;
    if (to === targetIdRef.current) {
      setText((current) => {
        const next = `${current}${transcriptSeparator(current)}${trimmed}`;
        setCaret({ start: next.length, end: next.length });
        setMoveCaret({ start: next.length, end: next.length });
        return next;
      });
      return;
    }
    composerDrafts.append(backendId, to, trimmed);
  }, [backendId]);
  const openVoiceSettings = useCallback(() => router.push('/settings/voice-input'), []);
  const voice = useVoiceInput({
    target: targetId,
    backendId,
    api: voiceApi,
    onTranscript: onVoiceTranscript,
    notify,
    openSettings: openVoiceSettings,
  });
  // Unsent contents outlive the screen (`composerMemory`); a draft that became
  // a conversation moves them to its id.
  const savedTarget = useRef(targetId);
  useEffect(() => {
    if (savedTarget.current !== targetId) composerMemory.drop(backendId, savedTarget.current);
    savedTarget.current = targetId;
    composerMemory.save(backendId, targetId, { text, skills, attachments }, !text.trim() && !skills.length && !items.length);
  }, [backendId, targetId, text, skills, attachments, items]);
  const {
    models,
    choice,
    config,
    modes,
    runModes,
    sendOptions,
    plainSendOptions,
    missingPermission,
    smartAvailable,
    smartPhase,
    smartSkill,
    smartMissingSkill,
  } = usePromptOptions(backendId, provider, targetId, workspacePath, skills);
  const selectedModel = models.find((model) => model.id === choice.model);
  const modelLabel = selectedModel ? selectedModel.displayName || selectedModel.id : t('chat.modelDefault');
  const effort = displayedEffort(selectedModel, choice);

  const setRunModes = (patch: Partial<typeof runModes>) => modelCatalog.rememberRunModes(backendId, provider, { ...runModes, ...patch });
  const workModeOptions = [
    ...(['implement', 'plan'] as const).map((mode) => ({ id: mode, label: t(WORK_MODE_LABELS[mode]) })),
    ...(smartAvailable ? [{ id: 'smart' as const, label: t('chat.modeSmart') }] : []),
  ];
  const workModeLabel = smartPhase === 'plan'
    ? t('chat.modeSmartPlanning')
    : smartPhase === 'execute'
      ? t('chat.modeSmartExecuting')
      : t(WORK_MODE_LABELS[runModes.workMode]);

  const agents = onProviderChange
    ? link.providers.filter((item) => item.available)
    : link.providers.filter((item) => item.id === provider);
  const agentName = link.providers.find((item) => item.id === provider)?.displayName || provider;

  const addSources = (sources: readonly AttachmentSource[], options?: { pasted?: boolean }) => {
    for (const source of sources) {
      const refused = attachments.add(source, options);
      if (refused) {
        notify({ status: 'warning', title: refused });
        return;
      }
    }
  };

  const addClipboard = (clipboard: ClipboardContent) => {
    if (clipboard.kind === 'image') addSources([clipboard.source]);
    else if (clipboard.kind === 'empty') notify(t('chat.clipboardEmpty'));
    else if (pastedTextDisposition(clipboard.text) === 'file') addSources([textSource(`${t('chat.pastedTextName')}.md`, clipboard.text)], { pasted: true });
    else setText((current) => current + clipboard.text);
  };

  const reading = async (read: () => Promise<void>) => {
    try {
      await read();
    } catch (error) {
      notify({ status: 'danger', title: t('chat.attachmentReadFailed'), description: error instanceof Error ? error.message : String(error) });
    }
  };

  const attach = (kind: AttachKind) => reading(async () => {
    if (kind === 'photos') addSources(await pickPhotos(MAX_COMPOSER_ATTACHMENTS - items.length));
    else if (kind === 'files') addSources(await pickFiles());
    else addClipboard(await readClipboard());
  });

  // Text pasted past the inline limit goes up as a Markdown file, as on the desktop.
  const change = (next: string) => {
    const pasted = insertion(text, next);
    if (pasted && pastedTextDisposition(pasted.inserted) === 'file') {
      setText(pasted.before + pasted.after);
      addSources([textSource(`${t('chat.pastedTextName')}.md`, pasted.inserted)], { pasted: true });
      return;
    }
    setText(next);
  };

  /** Sends now, or at `scheduleAt` (scheduled send); resolves whether the message was accepted. */
  const send = (scheduleAt?: Date): Promise<boolean> => sendMessage(text, { ...sendOptions, ...(scheduleAt ? { scheduleAt } : {}) });

  const sendMessage = async (message: string, options: typeof sendOptions & { scheduleAt?: Date }): Promise<boolean> => {
    const blocked = attachments.blocker() ?? (missingPermission ? t('sess.permissionSelectRequired') : null);
    if (blocked) {
      notify({ status: 'warning', title: blocked });
      return false;
    }
    if (smartMissingSkill && smartWorkMode.warnMissingSkillOnce(backendId, targetId, smartMissingSkill)) {
      notify({ status: 'warning', title: t('smart.skillMissing', { skill: smartMissingSkill }) });
    }
    setText('');
    // Sent images keep their local thumbnails under the message while the app runs.
    for (const item of items) if (item.uploaded && item.previewUri) sentAttachments.rememberPreview(item.uploaded.path, item.previewUri);
    const result = await session.send(message, {
      ...options,
      content: attachments.content(),
      skills: mergeSmartSkill(promptSkills(skills), smartSkill),
    });
    if (result === 'sent') {
      attachments.clear();
      setSkills([]);
    }
    // A prompt the backend rejected comes back to the composer; so does one
    // whose outcome is unconfirmed, locked until the journal settles it
    // (the desktop's `submissionStatus` 'unknown').
    else setText((current) => current || message);
    return result === 'sent';
  };

  // An unconfirmed send was settled: delivered drops the draft, otherwise it
  // stays here to send again (the desktop's `restorePendingSubmission`).
  useEffect(() => {
    const apply = () => {
      const { settled } = session.state.get();
      if (!settled) return;
      session.takeSettled(settled.requestId);
      if (!settled.delivered) return;
      setText('');
      attachments.clear();
      setSkills([]);
    };
    apply();
    return session.state.subscribe(apply);
  }, [session, attachments]);

  /** Clears the draft for an action and puts it back when the action fails. */
  const clearing = async (action: () => Promise<boolean>): Promise<void> => {
    const message = text;
    setText('');
    if (!await action()) setText((current) => current || message);
  };
  const failed = (fallback: string) => (error: unknown) => {
    notify({ status: 'danger', title: error instanceof Error && error.message ? error.message : fallback });
    return false;
  };

  /**
   * Runs a TodeX slash command instead of sending it (the desktop's
   * `sendSlashCommand`; planned by `planSlashCommand`); false when the text
   * goes to the agent as typed. A refused command keeps the draft.
   */
  const runSlashCommand = async (): Promise<boolean> => {
    const listed = conversationId ? conversationList.find(backendId, conversationId) : undefined;
    const action = planSlashCommand(text, {
      provider,
      controlActions,
      catalog: commandCatalog.commands(backendId, provider, conversationId || undefined),
      piStatus: commandCatalog.status(backendId, provider, conversationId || undefined),
      conversation: Boolean(conversationId),
      ephemeral,
    });
    const refuse = (title: string, description?: string) => {
      notify({ status: 'warning', title, ...(description ? { description } : {}) });
      return true;
    };
    switch (action.kind) {
      case 'text':
        return false;
      case 'keep':
        return true;
      case 'refused':
        return action.title ? refuse(action.title, action.message) : refuse(action.message);
      case 'refreshCommands':
        setText('');
        void commandCatalog.refresh(backendId, provider, workspacePath, conversationId || undefined);
        return true;
      case 'compact':
        await clearing(() => session.compact(action.instructions, ephemeral));
        return true;
      case 'goal':
        await clearing(() => session.goal(action.action, action.objective));
        return true;
      case 'retry':
        await clearing(() => session.retry());
        return true;
      case 'resume':
        await clearing(() => session.resume());
        return true;
      case 'fork':
        if (!listed || !onFork) return refuse(t('sess.operationUnsupported'));
        await clearing(() => conversationActions.fork(listed).then((id) => {
          onFork(id);
          return true;
        }, failed(t('sess.forkFailed'))));
        return true;
      case 'rename':
        if (!action.title) return refuse(t('alert.nameRequired'), t('alert.conversationTitleBody'));
        if (!listed) return refuse(t('sess.operationUnsupported'));
        await clearing(() => conversationActions.rename(listed, action.title).then(() => true, failed(t('sess.renameFailed'))));
        return true;
      case 'new':
        // The desktop's `createConversation` in this workspace, with this agent.
        setText('');
        openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: 'new', workspaceId, provider } });
        return true;
      case 'permissions':
        if (!modes.length) return refuse(t('sess.permissionNotProvided'));
        setText('');
        if (action.mode && modes.includes(action.mode)) {
          setRunModes({ permissionMode: action.mode });
          notify({ title: t('sess.permissionSettings'), description: t('sess.permissionApplyNext') });
        } else {
          // The desktop's permissions menu.
          openSheet('permission');
        }
        return true;
      case 'approve': {
        const pending = session.state.get().runtime?.pendingPermissions ?? [];
        // The named request, else this conversation's oldest open one.
        const target = action.requestId ? pending.find((permission) => permission.id === action.requestId) : pending[0];
        if (!target) return refuse(t('alert.noPendingRequests'), t('alert.noPendingRequestsBody'));
        await clearing(() => session.respond(target, action.allow));
        return true;
      }
      case 'mention':
        replaceText('@', 1);
        return true;
      case 'plan':
        if (!config?.supportsPlan) return refuse(t('sess.operationUnsupported'));
        smartWorkMode.clearConversation(backendId, targetId);
        setRunModes({ workMode: 'plan' });
        if (!action.prompt) {
          setText('');
          return true;
        }
        await sendMessage(action.prompt, { ...plainSendOptions, workMode: 'plan' });
        return true;
      case 'diff':
        if (!conversationId || !workspacePath) return refuse(t('alert.noWorkspace'));
        setText('');
        // The scope the workbench shows under Settings → General's sharing mode ("None" keeps its own).
        workbenchTabs.openGitDiff(workbenchScopeFor(
          { backendId, conversationId, workspaceId: workspaceId === NONE_WORKSPACE_ID ? '' : workspaceId },
          preferences.state.get().workbenchSharing,
        ));
        onShowWorkbench?.();
        return true;
      case 'copy': {
        const reply = lastReplyText(session.state.get().runtime?.timeline ?? []);
        if (reply === null) return refuse(t('alert.noCodexReply'));
        setText('');
        await Clipboard.setStringAsync(reply);
        notify({ status: 'success', title: t('sess.copiedLastResponse') });
        return true;
      }
    }
  };

  /**
   * Sends the message as a new private conversation in this workspace with
   * the composer's agent and settings (the desktop's `sendPrivateChat`), then
   * opens it; this conversation stays as it was.
   */
  const sendPrivate = async () => {
    const message = text;
    if (!message.trim() && !skills.length) return;
    if (missingPermission) {
      notify({ status: 'warning', title: t('sess.permissionSelectRequired') });
      return;
    }
    const target = links.link(backendId);
    const api = target?.api();
    if (!target || !api) return;
    setText('');
    try {
      const manifest = await sendPrivateMessage(api, (type, payload) => target.request(type, payload, 30_000), {
        provider,
        workspace: workspacePath,
        title: conversationTitleFrom(message),
        fields: promptFields(message, { ...sendOptions, skills: mergeSmartSkill(promptSkills(skills), smartSkill) }),
      });
      conversationList.upsert(backendId, manifest);
      setSkills([]);
      setSendMode(null);
      onPrivateSent?.(manifest.id);
    } catch (error) {
      notify({ status: 'danger', title: t('proto.sendFailed'), description: error instanceof Error ? error.message : String(error) });
      setText((current) => current || message);
    }
  };

  /** Send applies the mode set on the wheel; a TodeX slash command runs instead, as on the desktop. */
  const submit = async () => {
    if (unconfirmed) return;
    if (text.trim().startsWith('/') && await runSlashCommand()) return;
    if (sendMode?.kind === 'private') return sendPrivate();
    if (sendMode?.kind === 'schedule') {
      if (await send(sendMode.at)) setSendMode(null);
      return;
    }
    await send();
  };

  // The send wheel: scheduled send keeps this conversation's agent, model and
  // modes; a private send starts a private conversation with them. The two
  // exclude each other (a private conversation cannot be scheduled).
  const privateReason = !workspacePath ? t('private.needsWorkspace')
    : !providerPrivateMode(link.providers.find((item) => item.id === provider)) ? t('private.agentUnsupported')
      : items.length ? t('sendWheel.privateNoAttachments') : undefined;
  const wheelItems: SendWheelItem[] = ephemeral ? [] : [
    ...(scheduleFeature && supportsScheduledConversations(link.providers, provider) ? [{
      id: 'schedule',
      label: t('schedule.send'),
      icon: 'timer-outline' as const,
      reason: activeSchedule(schedule) ? t('sendWheel.alreadyScheduled') : undefined,
      selected: sendMode?.kind === 'schedule',
    }] : []),
    ...(onPrivateSent ? [{ id: 'private', label: t('sendWheel.private'), icon: 'eye-off-outline' as const, reason: privateReason, selected: sendMode?.kind === 'private' }] : []),
  ];
  const openWheel = () => sendRef.current?.measureInWindow((x, y, width, height) => setWheel({ x, y, width, height }));
  const sendModeLabel = sendMode?.kind === 'schedule'
    ? t('sendWheel.scheduledFor', { at: formatScheduleTime(sendMode.at) })
    : sendMode ? t('sendWheel.privateSet') : '';


  const effectivePermission = smartPhase === 'execute' ? SMART_EXECUTE_PERMISSION : runModes.permissionMode;
  const effectivePermissionIcon = permissionIcon(effectivePermission);
  const effectiveWorkMode: WorkMode | 'smart' = smartPhase ? 'smart' : runModes.workMode;
  const effectiveWorkModeIcon = workModeIcon(effectiveWorkMode);
  const permissionLabel = smartPhase === 'execute'
    ? `${t(PERMISSION_LABELS[SMART_EXECUTE_PERMISSION])} (${t('chat.smartPermissionHint')})`
    : runModes.permissionMode ? t(PERMISSION_LABELS[runModes.permissionMode]) : t('chat.permissionUnavailable');

  const showStopTurn = running || (sending && Boolean(conversationId));
  const showStopBackground = !showStopTurn && Boolean(canStopBackground && onStopBackground);
  const showStop = showStopTurn || showStopBackground;
  const stopAction = showStopTurn ? () => { void session.stop(); } : () => { onStopBackground?.(); };
  const isStopping = showStopTurn ? stopping : stoppingBackground;
  const stopLabel = showStopTurn ? t('chat.stop') : t('chat.stopBackground');
  const canQueue = Boolean(capabilities?.backendQueue);

  const selectWorkMode = (workMode: (typeof workModeOptions)[number]['id']) => {
    if (workMode === 'smart') {
      const listed = conversationId ? conversationList.find(backendId, conversationId) : undefined;
      const { runtime } = session.state.get();
      const sequence = Math.max(
        runtime?.appliedSequence ?? 0,
        runtime?.highWaterSequence ?? 0,
        listed?.lastSequence ?? 0,
      );
      smartWorkMode.startPlan(backendId, targetId, sequence, !(listed?.ephemeral ?? false));
      return;
    }
    smartWorkMode.clearConversation(backendId, targetId);
    setRunModes({ workMode });
  };

  const sheet: {
    title: string;
    options: readonly ComposerSheetOption[];
    value?: string | null;
    onSelect: (id: string) => void;
  } = sheetKind === 'agent'
    ? {
      title: t('chat.selectAgent'),
      value: provider,
      options: agents.map((item) => ({
        id: item.id,
        label: item.displayName || item.id,
        icon: <ProviderIcon provider={item.id} color={foregroundColor} size={18} />,
      })),
      onSelect: (id) => {
        const picked = agents.find((item) => item.id === id);
        if (picked) onProviderChange?.(picked.id);
      },
    }
    : sheetKind === 'permission'
      ? {
        title: t('chat.selectPermission'),
        value: effectivePermission,
        options: modes.map((mode) => {
          const icon = permissionIcon(mode, true);
          return {
            id: mode,
            label: t(PERMISSION_LABELS[mode]),
            icon: <Icon name={icon.name} size={18} className={icon.colorClass} />,
          };
        }),
        onSelect: (id) => {
          const picked = modes.find((mode) => mode === id);
          if (picked) setRunModes({ permissionMode: picked });
        },
      }
      : sheetKind === 'workMode'
        ? {
          title: t('chat.selectWorkMode'),
          value: effectiveWorkMode,
          options: workModeOptions.map((item) => {
            const icon = workModeIcon(item.id, true);
            return {
              id: item.id,
              label: item.label,
              icon: <Icon name={icon.name} size={18} className={icon.colorClass} />,
            };
          }),
          onSelect: (id) => {
            const picked = workModeOptions.find((item) => item.id === id);
            if (picked) selectWorkMode(picked.id);
          },
        }
        : {
          title: t('chat.addAttachment'),
          options: [
            { id: 'photos', label: t('chat.attachPhotos'), icon: <Icon name="images-outline" size={18} className="text-foreground" /> },
            { id: 'files', label: t('chat.attachFiles'), icon: <Icon name="document-outline" size={18} className="text-foreground" /> },
            { id: 'clipboard', label: t('chat.attachClipboard'), icon: <Icon name="clipboard-outline" size={18} className="text-foreground" /> },
          ],
          onSelect: (id) => {
            if (id === 'photos' || id === 'files' || id === 'clipboard') void attach(id);
          },
        };

  return (
    <>
      <Composer
        value={text}
        onChange={change}
        onSend={() => { void submit(); }}
        onSendLongPress={wheelItems.length ? openWheel : undefined}
        sendHint={wheelItems.length ? t('sendWheel.holdHint') : undefined}
        sendRef={sendRef}
        onStop={stopAction}
        running={showStop}
        stopping={isStopping}
        stopLabel={stopLabel}
        canQueue={showStopTurn && canQueue}
        sending={sending}
        disabled={disabled || unconfirmed}
        canSend={Boolean(text.trim()) || items.length > 0 || skills.length > 0}
        attachments={items}
        canAttach={items.length < MAX_COMPOSER_ATTACHMENTS && sendMode?.kind !== 'private'}
        onOpenAttach={() => openSheet('attach')}
        keepOpen={pickingModel || sheetOpen || contextOpen || sendMode !== null || voice.phase !== 'idle'}
        onPasteImages={(uris) => { if (sendMode?.kind !== 'private') void reading(async () => addSources(await pastedImageFiles(uris))); }}
        onRetryAttachment={(id) => attachments.retry(id)}
        onRemoveAttachment={(id) => attachments.remove(id)}
        onOpenAttachment={setPreviewId}
        selection={moveCaret}
        onSelectionChange={(next) => {
          setCaret(next);
          setMoveCaret(undefined);
        }}
        suggestions={menu ? <ComposerSuggestions label={menu.label} rows={menu.rows} empty={menu.empty} loading={menu.loading} hint={menu.hint} /> : null}
        onReturn={() => {
          const first = menu?.rows[0];
          if (!first) return false;
          first.onPress();
          return true;
        }}
        skills={skills.length ? (
          <View className="flex-row flex-wrap gap-1.5 px-1">
            {skills.map((skill) => (
              <Pressable
                key={skill.resourceId || `${skill.name}:${skill.path}`}
                accessibilityRole="button"
                accessibilityLabel={t('chat.removeAttachment', { name: skill.name })}
                onPress={() => setSkills((current) => current.filter((item) => item !== skill))}
                className="flex-row items-center gap-1 rounded-md bg-surface px-2 py-1 active:opacity-70"
              >
                <Icon name="sparkles-outline" size={12} className="text-muted" />
                <Text size="xs" className="font-medium text-foreground">{skill.name}</Text>
                <Icon name="close" size={12} className="text-muted" />
              </Pressable>
            ))}
          </View>
        ) : null}
        controls={(
          <>
            <ComposerControl
              label={`${t('chat.selectAgent')}: ${agentName}`}
              isDisabled={!onProviderChange || sending || unconfirmed || agents.length < 2}
              onPress={() => openSheet('agent')}
            >
              <ProviderIcon provider={provider} color={mutedColor} size={18} />
            </ComposerControl>
            {/* The desktop's model control: a chip in the effort's colour; Smart work mode picks the model itself. */}
            <ComposerControl
              label={[t('chat.selectModel'), modelLabel, smartPhase ? t('chat.smartModelHint') : effort ? effortLabel(effort) : ''].filter(Boolean).join(': ')}
              isDisabled={!models.length || smartPhase !== null || unconfirmed}
              onPress={() => setPickingModel(true)}
            >
              <Icon name="hardware-chip-outline" size={18} className={effort ? effortColors(effort).text : 'text-muted'} />
            </ComposerControl>
            {modes.length ? (
              <ComposerControl
                label={`${t('chat.selectPermission')}: ${permissionLabel}`}
                isDisabled={running || smartPhase === 'execute' || unconfirmed || modes.length < 2}
                onPress={() => openSheet('permission')}
              >
                <Icon name={effectivePermissionIcon.name} size={18} className={effectivePermissionIcon.colorClass} />
              </ComposerControl>
            ) : null}
            {config?.supportsPlan ? (
              <ComposerControl
                label={`${t('chat.selectWorkMode')}: ${workModeLabel}`}
                isDisabled={running || unconfirmed || workModeOptions.length < 2}
                onPress={() => openSheet('workMode')}
              >
                <Icon name={effectiveWorkModeIcon.name} size={18} className={effectiveWorkModeIcon.colorClass} />
              </ComposerControl>
            ) : null}
          </>
        )}
        trailing={(
          <>
            {sendMode ? (
              // How the next message goes; pressing it goes back to sending now.
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${sendModeLabel} · ${t('sendWheel.clear')}`}
                onPress={() => setSendMode(null)}
                className="h-9 flex-row items-center gap-1.5 rounded-full border border-primary px-2.5 active:opacity-70"
              >
                <Icon name={sendMode.kind === 'schedule' ? 'timer-outline' : 'eye-off-outline'} size={16} className="text-primary" />
                <Text size="sm" className="font-medium text-primary">
                  {sendMode.kind === 'schedule' ? formatScheduleTime(sendMode.at).slice(11) : t('sendWheel.private')}
                </Text>
              </Pressable>
            ) : null}
            {showVoice ? <VoiceInputButton voice={voice} disabled={disabled || unconfirmed} /> : null}
            {conversationId ? (
              <ContextMeter
                session={session}
                backendId={backendId}
                provider={provider}
                agentName={agentName}
                models={models}
                modelId={choice.model}
                onCompact={canCompact && !running && !sending && !unconfirmed ? () => { void session.compact('', ephemeral); } : undefined}
                onOpenChange={setContextOpen}
              />
            ) : null}
          </>
        )}
      />
      <SendWheel
        open={wheel !== null}
        anchor={wheel}
        items={wheelItems}
        onSelect={(id) => {
          if (id === 'schedule') setSchedulingSend(true);
          else if (id === 'private') setSendMode({ kind: 'private' });
        }}
        onClose={() => setWheel(null)}
      />
      {schedulingSend ? (
        // Picks the time only: the message goes when it is sent.
        <ScheduleTimeDialog
          open
          mode="create"
          initial={sendMode?.kind === 'schedule' ? sendMode.at : defaultScheduleTime()}
          timeZoneName={timeZoneName}
          onClose={() => setSchedulingSend(false)}
          onConfirm={(at) => {
            setSendMode({ kind: 'schedule', at });
            return Promise.resolve(true);
          }}
        />
      ) : null}
      <AttachmentPreviewSheet
        attachment={preview}
        onClose={() => setPreviewId(null)}
        onSaveText={(edited) => {
          if (previewId) attachments.saveText(previewId, edited);
          setPreviewId(null);
        }}
        onExpandText={previewItem?.pasted ? (expanded) => {
          const next = appendDraftText(text, expanded, false);
          setText(next);
          setCaret({ start: next.length, end: next.length });
          setMoveCaret({ start: next.length, end: next.length });
          attachments.remove(previewItem.id);
          setPreviewId(null);
        } : undefined}
        onJump={previewMessage && chatActions ? () => {
          setPreviewId(null);
          chatActions.jumpTo(previewMessage);
        } : undefined}
      />
      <CustomAgentSheet
        isOpen={customAgentOpen}
        backendId={backendId}
        providers={link.providers}
        initialAgent={provider}
        onInsert={(chosen) => {
          setCustomAgentOpen(false);
          customAgentInsertRef.current?.(formatCustomAgentMention(chosen));
          customAgentInsertRef.current = null;
        }}
        onClose={() => {
          setCustomAgentOpen(false);
          customAgentInsertRef.current = null;
        }}
      />
      <ModelSheet
        isOpen={pickingModel}
        onOpenChange={setPickingModel}
        models={models}
        choice={choice}
        onChange={(next) => modelCatalog.remember(backendId, provider, next)}
        provider={provider}
      />
      <ComposerOptionSheet
        isOpen={sheetOpen}
        onOpenChange={setSheetOpen}
        title={sheet.title}
        options={sheet.options}
        value={sheet.value}
        onSelect={sheet.onSelect}
      />
    </>
  );
});
