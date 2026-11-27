import type { ConversationManifest, ProviderDescriptor, ProviderKind, V2ApiClient } from '@todex/protocol/v2';
import { t } from '../i18n';

// Private (RAM-only) conversations, ported from the desktop's
// session/privateConversations.ts and `createPrivateConversation`: they live
// only in the daemon's memory, need a real workspace, and only agents that
// declare `privateConversations` can hold one (TodeX_backend docs/API.md, 隐私对话).

export type PrivateMode = 'native' | 'scrubbed';

/** How the agent keeps a private conversation, or null when it cannot hold one. */
export function providerPrivateMode(provider: Pick<ProviderDescriptor, 'capabilities'> | undefined): PrivateMode | null {
  const mode = provider?.capabilities.privateConversations;
  return mode === 'native' || mode === 'scrubbed' ? mode : null;
}

/** The agent a private conversation starts with: the suggested one when it can hold one, else the first that can. */
export function privateDefaultProvider(providers: readonly Pick<ProviderDescriptor, 'id' | 'capabilities'>[], suggested: ProviderKind | undefined): ProviderKind | undefined {
  const eligible = providers.filter((provider) => providerPrivateMode(provider));
  return eligible.some((provider) => provider.id === suggested) ? suggested : eligible[0]?.id;
}

/**
 * Creates the private conversation at once, so attachments can upload into its
 * private folder. A backend that ignores `ephemeral` creates an ordinary
 * conversation instead: that one is deleted again and the backend reported as
 * too old, so nothing the person meant to keep private is written to its journal.
 */
export async function createPrivateConversation(
  api: Pick<V2ApiClient, 'createConversation' | 'deleteConversation'>,
  input: { provider: ProviderKind; workspace: string; title?: string },
): Promise<ConversationManifest> {
  const manifest = await api.createConversation({ provider: input.provider, workspace: input.workspace, ephemeral: true, ...(input.title ? { title: input.title } : {}) });
  if (manifest.ephemeral === true) return manifest;
  try {
    await api.deleteConversation(manifest.id);
  } catch (error) {
    throw new Error(`${t('private.backendUnsupported')} (${error instanceof Error ? error.message : String(error)})`);
  }
  throw new Error(t('private.backendUnsupported'));
}

/**
 * Sends a message as a new private conversation (the send button's wheel,
 * the desktop's `sendPrivateChat`): creates it in the workspace with the
 * composer's agent, then prompts it with the composer's fields. Resolves the
 * new conversation.
 */
export async function sendPrivateMessage(
  api: Pick<V2ApiClient, 'createConversation' | 'deleteConversation'>,
  request: (type: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>,
  input: { provider: ProviderKind; workspace: string; title?: string; fields: Record<string, unknown> },
): Promise<ConversationManifest> {
  const manifest = await createPrivateConversation(api, input);
  await request('conversation.prompt', { conversationId: manifest.id, ...input.fields });
  return manifest;
}
