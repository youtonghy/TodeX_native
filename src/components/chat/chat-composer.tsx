import { pastedTextDisposition } from '@todex/protocol/promptUploads';
import type { PermissionMode, ProviderKind, WorkMode } from '@todex/protocol/v2';
import { Chip, useToast } from 'heroui-native';
import { useState } from 'react';
import { Text } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { pastedContent, pastedImageFiles, pickFiles, pickPhotos, readClipboard, textSource, type ClipboardContent } from '../../platform/attachments';
import { modelCatalog } from '../../session';
import type { ChatSession } from '../../session/chat';
import { links } from '../../session/links';
import { displayedEffort, effortLabel, permissionModes, resolveChoice, resolveRunModes } from '../../session/models';
import { useStore } from '../../session/store';
import { ComposerAttachments, MAX_COMPOSER_ATTACHMENTS, insertion, type AttachmentSource } from '../../session/uploads';
import { useLinkStatus } from '../../session/useLinks';
import { Icon } from '../icon';
import { Composer } from './composer';
import { OptionMenu, type AttachKind } from './composer-controls';
import { effortColors, ModelSheet } from './model-sheet';

const PERMISSION_LABELS: Record<PermissionMode, MessageKey> = {
  ask: 'chat.permissionAsk',
  'accept-edits': 'chat.permissionAcceptEdits',
  auto: 'chat.permissionAuto',
  'full-access': 'chat.permissionFullAccess',
};
const WORK_MODE_LABELS: Record<WorkMode, MessageKey> = { implement: 'chat.modeImplement', plan: 'chat.modePlan' };

/**
 * The conversation's composer: text, attachments, and the agent, model,
 * permission and work mode of the next prompt (the desktop's ChatPanel
 * composer). Model and modes are remembered per backend and agent; the
 * agent can change only on a draft (`onProviderChange`).
 */
export function ChatComposer({ session, backendId, provider, onProviderChange, running, disabled }: {
  session: ChatSession;
  backendId: string;
  provider: ProviderKind;
  onProviderChange?: (provider: ProviderKind) => void;
  running: boolean;
  disabled: boolean;
}) {
  const t = useT();
  const { toast } = useToast();
  const state = useStore(session.state);
  const link = useLinkStatus(backendId);
  const [text, setText] = useState('');
  const [pickingModel, setPickingModel] = useState(false);
  const [attachments] = useState(() => new ComposerAttachments(() => links.link(backendId)?.api() ?? null));
  const items = useStore(attachments.items);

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
        controls={(
          <>
            <OptionMenu
              icon="hardware-chip-outline"
              title={t('chat.selectAgent')}
              label={agentName}
              options={agents.map((item) => ({ id: item.id, label: item.displayName || item.id }))}
              value={provider}
              onChange={(next) => onProviderChange?.(next)}
              isDisabled={!onProviderChange || state.sending}
            />
            {models.length ? (
              <Chip size="sm" variant="secondary" onPress={() => setPickingModel(true)} accessibilityLabel={t('chat.selectModel')}>
                <Icon name="sparkles-outline" size={12} className="text-muted" />
                <Chip.Label>
                  {modelLabel}
                  {effort ? <Text className={`font-semibold ${effortColors(effort).text}`}> · {effortLabel(effort)}</Text> : null}
                </Chip.Label>
              </Chip>
            ) : null}
            {modes.length ? (
              <OptionMenu
                icon="shield-checkmark-outline"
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
                icon={runModes.workMode === 'plan' ? 'map-outline' : 'play-outline'}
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
