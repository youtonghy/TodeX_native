import { deviceIdentityFromSecret } from '@todex/protocol/deviceAuth';
import type { ProviderKind } from '@todex/protocol/v2';
import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { Alert, Button, CloseButton, Spinner, Typography } from 'heroui-native';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from '../../../components/safe-area-view';
import { Composer } from '../../../components/chat/composer';
import { ConversationActionsSheet } from '../../../components/conversations/conversation-actions';
import { Icon } from '../../../components/icon';
import { ModelSheet } from '../../../components/chat/model-sheet';
import { PermissionCard } from '../../../components/chat/permission-card';
import { TimelineItem } from '../../../components/chat/timeline-item';
import { useT } from '../../../i18n';
import { conversationList, historyKeys, modelCatalog } from '../../../session';
import { ChatSession, type ChatTarget } from '../../../session/chat';
import { buildChatItems } from '../../../session/chatItems';
import { NONE_WORKSPACE_ID } from '../../../session/conversations';
import { links } from '../../../session/links';
import { resolveChoice, type ModelChoice } from '../../../session/models';
import { useStore } from '../../../session/store';
import { useBackend } from '../../../session/useBackends';
import { useBackendConversations } from '../../../session/useConversations';
import { useLinkStatus } from '../../../session/useLinks';

const NEW = 'new';

/**
 * The inverted list sits inside a keyboard-avoiding column, so it cannot take the
 * automatic inset under SDK 58's transparent iOS header: keep the header opaque
 * (the navigation theme gives it the screen's background).
 */
const OPAQUE_HEADER = { headerTransparent: false, headerShadowVisible: false } as const;

function Chat({ backendId, target, title, provider, workspacePath }: {
  backendId: string;
  target: ChatTarget;
  title: string;
  provider: ProviderKind;
  workspacePath: string;
}) {
  const t = useT();
  const profile = useBackend(backendId);
  const [session] = useState(() => new ChatSession(backendId, target, {
    links,
    decryptor: (id) => historyKeys.decryptor(id),
    onUnlocked: (listener) => historyKeys.onUnlocked(listener),
    onCreated: (id, manifest) => {
      conversationList.upsert(id, manifest);
      router.setParams({ conversationId: manifest.id });
    },
  }));
  const state = useStore(session.state);
  const link = useLinkStatus(backendId);
  const [text, setText] = useState('');
  const [pickingModel, setPickingModel] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const listItem = useStore(conversationList.byBackend, (all) => all[backendId]?.conversations.find((entry) => entry.id === state.conversationId));
  useStore(modelCatalog.live);
  const remembered = useStore(modelCatalog.prefs, (prefs) => prefs[`${backendId}:${provider}`]);
  const models = modelCatalog.models(backendId, provider);
  const choice: ModelChoice = resolveChoice(models, remembered);
  const deviceId = useMemo(() => (profile ? deviceIdentityFromSecret(profile.deviceSecret)?.deviceId : undefined), [profile]);

  useEffect(() => {
    session.open();
    void modelCatalog.refresh(backendId, provider, workspacePath);
    return () => session.close();
  }, [session, backendId, provider, workspacePath]);

  const runtime = state.runtime;
  // Reading the conversation marks it read up to its latest event.
  useEffect(() => {
    if (state.conversationId && runtime?.appliedSequence) conversationList.markSeen(backendId, state.conversationId, runtime.appliedSequence);
  }, [backendId, state.conversationId, runtime?.appliedSequence]);

  const items = useMemo(() => (runtime ? buildChatItems(runtime, { hasEarlier: state.hasEarlier }) : []), [runtime, state.hasEarlier]);
  const running = runtime?.status === 'running' || runtime?.status === 'waitingPermission';
  const selectedModel = models.find((model) => model.id === choice.model);
  const modelLabel = selectedModel
    ? [selectedModel.displayName || selectedModel.id, choice.reasoningEffort].filter(Boolean).join(' · ')
    : t('chat.modelDefault');

  const send = async () => {
    const message = text;
    setText('');
    const accepted = await session.send(message, choice);
    // A prompt the backend rejected comes back to the composer.
    if (!accepted) setText((current) => current || message);
  };

  return (
    <SafeAreaView edges={['bottom']} className="flex-1 bg-background">
      <Stack.Screen
        options={{
          ...OPAQUE_HEADER,
          title: listItem?.title || title,
          headerRight: listItem ? () => (
            <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('conversations.actions')} onPress={() => setMenuOpen(true)}>
              <Icon name="ellipsis-horizontal" size={20} className="text-foreground" />
            </Button>
          ) : undefined,
        }}
      />
      <KeyboardAvoidingView behavior="padding" className="flex-1" keyboardVerticalOffset={90}>
        {state.opening && !items.length ? (
          <View className="flex-1 items-center justify-center gap-3">
            <Spinner />
            {link.phase !== 'open' ? <Typography.Paragraph color="muted">{t('conversations.notConnected')}</Typography.Paragraph> : null}
          </View>
        ) : (
          <FlatList
            inverted
            className="flex-1"
            contentContainerClassName="gap-4 px-4 py-4"
            data={items}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <TimelineItem item={item} loadingEarlier={state.loadingEarlier} onLoadEarlier={() => { void session.loadEarlier(); }} />
            )}
            ListEmptyComponent={(
              <View className="flex-1 items-center justify-center py-10" style={{ transform: [{ scaleY: -1 }] }}>
                <Typography.Paragraph color="muted">{t('chat.emptyHint')}</Typography.Paragraph>
              </View>
            )}
            keyboardShouldPersistTaps="handled"
          />
        )}
        <View className="gap-2 px-3">
          {state.error ? (
            <Alert status="danger">
              <Alert.Indicator />
              <Alert.Content><Alert.Description>{state.error}</Alert.Description></Alert.Content>
              <CloseButton onPress={() => session.clearError()} />
            </Alert>
          ) : null}
          {state.readOnly ? (
            <Alert status="warning">
              <Alert.Indicator />
              <Alert.Content><Alert.Description>{t('history.readOnlyPlaceholder')}</Alert.Description></Alert.Content>
            </Alert>
          ) : null}
          {runtime?.pendingPermissions.map((permission) => (
            <PermissionCard
              key={permission.id}
              conversationId={state.conversationId}
              permission={permission}
              deviceId={deviceId}
              onRespond={(selection) => { void session.respond(permission, selection); }}
            />
          ))}
        </View>
        {!state.readOnly ? (
          <Composer
            value={text}
            onChange={setText}
            onSend={() => { void send(); }}
            onStop={() => { void session.stop(); }}
            running={running}
            sending={state.sending}
            disabled={state.opening}
            modelLabel={modelLabel}
            onPickModel={models.length ? () => setPickingModel(true) : undefined}
          />
        ) : null}
      </KeyboardAvoidingView>
      <ConversationActionsSheet item={menuOpen ? listItem ?? null : null} onClose={() => setMenuOpen(false)} onDeleted={() => router.dismissTo('/')} />
      <ModelSheet
        isOpen={pickingModel}
        onOpenChange={setPickingModel}
        models={models}
        choice={choice}
        onChange={(next) => modelCatalog.remember(backendId, provider, next)}
      />
    </SafeAreaView>
  );
}

/** A conversation, or a new one (`new`) that is created on its first message. */
export default function ConversationScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ backendId: string; conversationId: string; workspaceId?: string; provider?: string }>();
  const data = useBackendConversations(params.backendId);
  // The target is fixed when the screen opens: a draft that becomes a
  // conversation keeps its session while the route id updates.
  const [initial] = useState(() => ({ conversationId: params.conversationId, workspaceId: params.workspaceId, provider: params.provider }));
  const item = data.conversations.find((entry) => entry.id === params.conversationId);
  const [target, setTarget] = useState<{ target: ChatTarget; provider: ProviderKind; workspacePath: string } | null>(null);

  const workspace = data.workspaces.find((entry) => entry.id === (item?.workspaceId ?? initial.workspaceId ?? NONE_WORKSPACE_ID));
  // A draft's agent must be one this backend offers (the route param is only text).
  const draftProvider = useStore(links.statuses, (statuses) => statuses[params.backendId]?.providers.find((entry) => entry.id === initial.provider)?.id);
  if (!target) {
    if (initial.conversationId === NEW && draftProvider) {
      const workspaceId = initial.workspaceId ?? NONE_WORKSPACE_ID;
      const scratch = workspaceId === NONE_WORKSPACE_ID;
      setTarget({
        target: { kind: 'draft', workspaceId, workspacePath: workspace?.path ?? '', scratch, provider: draftProvider },
        provider: draftProvider,
        workspacePath: workspace?.path ?? '',
      });
    } else if (item) {
      setTarget({
        target: {
          kind: 'conversation', conversationId: item.id, workspaceId: item.workspaceId, lastSequence: item.lastSequence,
          running: item.status === 'running' || item.status === 'waiting_permission', readOnly: item.legacyPlaintext,
        },
        provider: item.manifest.provider,
        workspacePath: item.manifest.workspace,
      });
    } else if (data.loadedAt) {
      return <Redirect href="/" />;
    }
  }

  if (!target) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        {/* Without a title the header falls back to the route name. */}
        <Stack.Screen options={{ ...OPAQUE_HEADER, title: '' }} />
        <Spinner />
      </View>
    );
  }
  const title = item?.title || (item ? t('chat.untitledConversation') : t('chat.newConversation'));
  return <Chat backendId={params.backendId} target={target.target} title={title} provider={target.provider} workspacePath={target.workspacePath} />;
}
