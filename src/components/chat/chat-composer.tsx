import { pastedTextDisposition } from '@todex/protocol/promptUploads';
import type { PermissionMode, ProviderKind, WorkMode } from '@todex/protocol/v2';
import type { ReferenceSuggestion, ReferenceType } from '@todex/protocol/referenceMenu';
import { useThemeColor, useToast } from 'heroui-native';
import { useEffect, useState } from 'react';
import { useT, type MessageKey } from '../../i18n';
import { pastedContent, pastedImageFiles, pickFiles, pickPhotos, readClipboard, textSource, type ClipboardContent } from '../../platform/attachments';
import { commandCatalog, modelCatalog } from '../../session';
import type { ChatSession } from '../../session/chat';
import { findMentionTrigger, insertMention, mentionPlan, searchMentionEntries, slashCommandQuery, slashSuggestions } from '../../session/composerSuggestions';
import { links } from '../../session/links';
import { displayedEffort, effortLabel, permissionModes, resolveChoice, resolveRunModes } from '../../session/models';
import { useStore } from '../../session/store';
import { ComposerAttachments, MAX_COMPOSER_ATTACHMENTS, insertion, type AttachmentSource } from '../../session/uploads';
import { useLinkStatus } from '../../session/useLinks';
import { Icon } from '../icon';
import { Composer } from './composer';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { ComposerControl, OptionMenu, type AttachKind } from './composer-controls';
import { ComposerSuggestions, type SuggestionRow } from './composer-suggestions';
import { effortColors, ModelSheet } from './model-sheet';

const PERMISSION_LABELS: Record<PermissionMode, MessageKey> = {
  ask: 'chat.permissionAsk',
  'accept-edits': 'chat.permissionAcceptEdits',
  auto: 'chat.permissionAuto',
  'full-access': 'chat.permissionFullAccess',
};
const WORK_MODE_LABELS: Record<WorkMode, MessageKey> = { implement: 'chat.modeImplement', plan: 'chat.modePlan' };
const REFERENCE_TYPE_KEYS: Partial<Record<ReferenceType, MessageKey>> = { file: 'chat.referenceTypeFile', folder: 'chat.referenceTypeFolder' };
/** Typing pauses this long before a workspace search runs. */
const ENTRY_SEARCH_DELAY_MS = 150;

/**
 * The conversation's composer: text, attachments, and the agent, model,
 * permission and work mode of the next prompt (the desktop's ChatPanel
 * composer). Model and modes are remembered per backend and agent; the
 * agent can change only on a draft (`onProviderChange`). `@` searches the
 * workspace's files and folders and `/` lists the agent's prompt commands,
 * as on the desktop.
 */
export function ChatComposer({ session, backendId, provider, workspacePath, onProviderChange, running, disabled }: {
  session: ChatSession;
  backendId: string;
  provider: ProviderKind;
  /** Where `@` searches; empty for a conversation without a workspace. */
  workspacePath: string;
  onProviderChange?: (provider: ProviderKind) => void;
  running: boolean;
  disabled: boolean;
}) {
  const t = useT();
  const { toast } = useToast();
  const mutedColor = useThemeColor('muted');
  const state = useStore(session.state);
  const link = useLinkStatus(backendId);
  const [text, setText] = useState('');
  const [pickingModel, setPickingModel] = useState(false);
  const [attachments] = useState(() => new ComposerAttachments(() => links.link(backendId)?.api() ?? null));
  const items = useStore(attachments.items);
  // The caret as the input reports it; `moveCaret` sets it once after an insertion.
  const [caret, setCaret] = useState({ start: 0, end: 0 });
  const [moveCaret, setMoveCaret] = useState<{ start: number; end: number }>();
  const [entries, setEntries] = useState<{ key: string; rows: ReferenceSuggestion[] }>({ key: '', rows: [] });

  // `@` before the caret: the type rows and, once something is typed, workspace entries.
  const mention = findMentionTrigger(text, Math.min(caret.end, text.length));
  const plan = mention ? mentionPlan(mention.query, (type) => {
    const key = REFERENCE_TYPE_KEYS[type];
    return key ? t(key) : type;
  }) : null;
  const search = plan?.entries && workspacePath ? plan.entries : null;
  const searchKey = search ? JSON.stringify([backendId, workspacePath, search.query, search.mode ?? '']) : '';
  useEffect(() => {
    if (!search) return;
    let active = true;
    const timer = setTimeout(() => {
      const api = links.link(backendId)?.api();
      if (!api) {
        setEntries({ key: searchKey, rows: [] });
        return;
      }
      searchMentionEntries(api, workspacePath, search)
        .then((rows) => { if (active) setEntries({ key: searchKey, rows }); })
        .catch(() => { if (active) setEntries({ key: searchKey, rows: [] }); });
    }, ENTRY_SEARCH_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searchKey covers `search`, a new object each render
  }, [searchKey]);
  const entryRows = search && entries.key === searchKey ? entries.rows : [];
  const searching = Boolean(search) && entries.key !== searchKey;

  // `/word` alone: the agent's prompt commands (Pi's catalog follows its session).
  const conversationId = state.conversationId || undefined;
  useEffect(() => {
    void commandCatalog.refresh(backendId, provider, workspacePath, conversationId);
  }, [backendId, provider, workspacePath, conversationId]);
  useStore(commandCatalog.live);
  const slashQuery = slashCommandQuery(text);
  const commands = slashQuery === null ? [] : slashSuggestions(commandCatalog.commands(backendId, provider, conversationId), slashQuery);

  const replaceText = (next: string, cursor: number) => {
    setText(next);
    setCaret({ start: cursor, end: cursor });
    setMoveCaret({ start: cursor, end: cursor });
  };
  const suggestionRows: SuggestionRow[] = commands.length
    ? commands.map((command) => ({
      id: `command:${command.name}`,
      title: `/${command.name}${command.argumentHint ? ` ${command.argumentHint}` : ''}`,
      description: command.description,
      onPress: () => {
        const next = `/${command.name} `;
        replaceText(next, next.length);
      },
    }))
    : mention && plan ? [...plan.typeRows, ...entryRows].map((row) => ({
      id: row.id,
      title: row.label,
      description: row.description,
      onPress: () => {
        if (row.action.kind !== 'insert') return;
        replaceText(insertMention(text, mention, row.action.text), mention.start + row.action.text.length);
      },
    })) : [];
  // A typed `@` with nothing to list still says so; `@` before a word that only
  // the desktop offers (`@chat:`) shows nothing.
  const showMentionMenu = Boolean(mention && plan && (plan.typeRows.length || search));
  const suggestions = commands.length || showMentionMenu ? (
    <ComposerSuggestions
      label={t(commands.length ? 'chat.commandSuggestions' : 'chat.referenceSuggestions')}
      rows={suggestionRows}
      loading={searching}
      empty={searching ? t('chat.searchingFiles') : t(search?.mode === 'folder' ? 'chat.noFolderSuggestions' : 'chat.noFileSuggestions')}
    />
  ) : null;

  useStore(modelCatalog.live);
  const rememberedModel = useStore(modelCatalog.prefs, (prefs) => prefs[`${backendId}:${provider}`]);
  const models = modelCatalog.models(backendId, provider);
  const choice = resolveChoice(models, rememberedModel);
  const selectedModel = models.find((model) => model.id === choice.model);
  const modelLabel = selectedModel ? selectedModel.displayName || selectedModel.id : t('chat.modelDefault');
  const effort = displayedEffort(selectedModel, choice);

  const rememberedModes = useStore(modelCatalog.runModes, (modes) => modes[`${backendId}:${provider}`]);
  const config = link.providers.find((item) => item.id === provider)?.capabilities.permissionConfig;
  const modes = permissionModes(config);
  const runModes = resolveRunModes(config, rememberedModes);
  const setRunModes = (patch: Partial<typeof runModes>) => modelCatalog.rememberRunModes(backendId, provider, { ...runModes, ...patch });

  const agents = onProviderChange
    ? link.providers.filter((item) => item.available)
    : link.providers.filter((item) => item.id === provider);
  const agentName = link.providers.find((item) => item.id === provider)?.displayName || provider;

  const addSources = (sources: readonly AttachmentSource[]) => {
    for (const source of sources) {
      const refused = attachments.add(source);
      if (refused) {
        toast.show({ variant: 'warning', label: refused });
        return;
      }
    }
  };

  const addClipboard = (clipboard: ClipboardContent) => {
    if (clipboard.kind === 'image') addSources([clipboard.source]);
    else if (clipboard.kind === 'empty') toast.show(t('chat.clipboardEmpty'));
    else if (pastedTextDisposition(clipboard.text) === 'file') addSources([textSource(`${t('chat.pastedTextName')}.md`, clipboard.text)]);
    else setText((current) => current + clipboard.text);
  };

  const reading = async (read: () => Promise<void>) => {
    try {
      await read();
    } catch (error) {
      toast.show({ variant: 'danger', label: t('chat.attachmentReadFailed'), description: error instanceof Error ? error.message : String(error) });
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
      addSources([textSource(`${t('chat.pastedTextName')}.md`, pasted.inserted)]);
      return;
    }
    setText(next);
  };

  const send = async () => {
    const blocked = attachments.blocker() ?? (modes.length && !runModes.permissionMode ? t('sess.permissionSelectRequired') : null);
    if (blocked) {
      toast.show({ variant: 'warning', label: blocked });
      return;
    }
    const message = text;
    setText('');
    const accepted = await session.send(message, {
      ...choice,
      ...(runModes.permissionMode ? { permissionMode: runModes.permissionMode } : {}),
      workMode: runModes.workMode,
      content: attachments.content(),
    });
    if (accepted) attachments.clear();
    // A prompt the backend rejected comes back to the composer.
    else setText((current) => current || message);
  };

  return (
    <>
      <Composer
        value={text}
        onChange={change}
        onSend={() => { void send(); }}
        onStop={() => { void session.stop(); }}
        running={running}
        sending={state.sending}
        disabled={disabled}
        canSend={Boolean(text.trim()) || items.length > 0}
        attachments={items}
        canAttach={items.length < MAX_COMPOSER_ATTACHMENTS}
        onAttach={(kind) => { void attach(kind); }}
        onPaste={(payload) => { void reading(async () => addClipboard(await pastedContent(payload))); }}
        onPasteImages={(uris) => { void reading(async () => addSources(await pastedImageFiles(uris))); }}
        onRetryAttachment={(id) => attachments.retry(id)}
        onRemoveAttachment={(id) => attachments.remove(id)}
        selection={moveCaret}
        onSelectionChange={(next) => {
          setCaret(next);
          setMoveCaret(undefined);
        }}
        suggestions={suggestions}
        onReturn={() => {
          const first = suggestionRows[0];
          if (!suggestions || !first) return false;
          first.onPress();
          return true;
        }}
        controls={(
          <>
            <OptionMenu
              icon={<ProviderIcon provider={provider} color={mutedColor} size={18} />}
              title={t('chat.selectAgent')}
              label={agentName}
              options={agents.map((item) => ({ id: item.id, label: item.displayName || item.id }))}
              value={provider}
              onChange={(next) => onProviderChange?.(next)}
              isDisabled={!onProviderChange || state.sending}
            />
            {models.length ? (
              <ComposerControl
                label={`${t('chat.selectModel')}: ${modelLabel}${effort ? ` · ${effortLabel(effort)}` : ''}`}
                onPress={() => setPickingModel(true)}
              >
                {/* The desktop's CPU mark takes the effort's colour. */}
                <Icon name="hardware-chip-outline" size={18} className={effort ? effortColors(effort).text : 'text-muted'} />
              </ComposerControl>
            ) : null}
            {modes.length ? (
              <OptionMenu
                icon={<Icon name="shield-outline" size={18} className="text-muted" />}
                title={t('chat.selectPermission')}
                label={runModes.permissionMode ? t(PERMISSION_LABELS[runModes.permissionMode]) : t('chat.permissionUnavailable')}
                options={modes.map((mode) => ({ id: mode, label: t(PERMISSION_LABELS[mode]) }))}
                value={runModes.permissionMode}
                onChange={(permissionMode) => setRunModes({ permissionMode })}
                isDisabled={running}
              />
            ) : null}
            {config?.supportsPlan ? (
              <OptionMenu
                icon={<Icon name="list-outline" size={18} className="text-muted" />}
                title={t('chat.selectWorkMode')}
                label={t(WORK_MODE_LABELS[runModes.workMode])}
                options={(['implement', 'plan'] as const).map((mode) => ({ id: mode, label: t(WORK_MODE_LABELS[mode]) }))}
                value={runModes.workMode}
                onChange={(workMode) => setRunModes({ workMode })}
                isDisabled={running}
              />
            ) : null}
          </>
        )}
      />
      <ModelSheet
        isOpen={pickingModel}
        onOpenChange={setPickingModel}
        models={models}
        choice={choice}
        onChange={(next) => modelCatalog.remember(backendId, provider, next)}
      />
    </>
  );
}
