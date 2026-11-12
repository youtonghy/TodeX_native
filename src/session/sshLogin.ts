import { isNotFoundError, isSshFailureKind, type SshFailureKind, type SshLoginAnswer, type SshLoginAnswerInput } from '@todex/protocol/ssh';
import { secretStore, type SecretStore } from '../platform/storage';
import { createStore, type Store } from './store';

/** Why the last answer did not log in: a failure kind, or a request error's message. */
export type SshLoginError = { failure?: SshFailureKind; message?: string; saved?: boolean };

/** A login an agent's `ssh_exec` waits on (`ssh.login.requested`) that needs the user's password. */
export type SshLoginPrompt = { backendId: string; conversationId: string; requestId: string; host: string; error?: SshLoginError };

export type SshLoginDeps = {
  answer: (backendId: string, host: string, input: SshLoginAnswerInput) => Promise<SshLoginAnswer>;
  secrets?: SecretStore;
};

/** SecureStore keys allow `[A-Za-z0-9._-]`: the host goes in as hex. */
export function sshPasswordKey(backendId: string, host: string): string {
  const hex = Array.from(new TextEncoder().encode(host), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `todex.sshPassword.v1.${backendId.replace(/[^A-Za-z0-9._-]/g, '_')}.${hex}`;
}

/**
 * Answers the logins agents wait on in the open conversations, after the
 * desktop's `SshLoginPrompter`: a password saved for the host is sent right
 * away; otherwise, or when it no longer works, the user is asked. Logging in
 * opens the connection the agent's command reuses; dismissing declines.
 */
export class SshLogins {
  readonly prompts: Store<SshLoginPrompt[]> = createStore<SshLoginPrompt[]>([]);
  private readonly handled = new Set<string>();
  private readonly secrets: SecretStore;

  constructor(private readonly deps: SshLoginDeps) {
    this.secrets = deps.secrets ?? secretStore;
  }

  /** The conversation's logins still pending: new ones are answered or asked for, gone ones close. */
  sync(backendId: string, conversationId: string, pending: readonly { requestId: string; host: string }[]): void {
    const open = new Set(pending.map((request) => request.requestId));
    this.prompts.set((all) => {
      const kept = all.filter((prompt) => prompt.backendId !== backendId || prompt.conversationId !== conversationId || open.has(prompt.requestId));
      return kept.length === all.length ? all : kept;
    });
    for (const request of pending) {
      const key = `${backendId}\n${request.requestId}`;
      if (this.handled.has(key) || !request.host) continue;
      this.handled.add(key);
      void this.begin({ backendId, conversationId, requestId: request.requestId, host: request.host });
    }
  }

  /** Logs in with `password`; a failure keeps the prompt open with the reason. */
  async submit(prompt: SshLoginPrompt, password: string, remember: boolean): Promise<void> {
    try {
      const result = await this.deps.answer(prompt.backendId, prompt.host, { requestId: prompt.requestId, password });
      if (result.status === 'failed') {
        this.setError(prompt.requestId, { failure: isSshFailureKind(result.failure) ? result.failure : 'other' });
        return;
      }
      this.close(prompt.requestId);
      if (result.status === 'connected' && remember) {
        await this.secrets.set(sshPasswordKey(prompt.backendId, prompt.host), password).catch(() => undefined);
      }
    } catch (error) {
      if (isNotFoundError(error)) this.close(prompt.requestId);
      else this.setError(prompt.requestId, { message: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Declines: the agent's command fails with an authentication error. */
  decline(prompt: SshLoginPrompt): void {
    this.close(prompt.requestId);
    void this.deps.answer(prompt.backendId, prompt.host, { requestId: prompt.requestId }).catch(() => undefined);
  }

  private async begin(prompt: SshLoginPrompt): Promise<void> {
    const saved = await this.secrets.get(sshPasswordKey(prompt.backendId, prompt.host)).catch(() => null);
    let error: SshLoginError | undefined;
    if (saved) {
      try {
        const result = await this.deps.answer(prompt.backendId, prompt.host, { requestId: prompt.requestId, password: saved, saved: true });
        if (result.status !== 'failed') return;
        error = { failure: isSshFailureKind(result.failure) ? result.failure : 'other', saved: true };
      } catch (failure) {
        if (isNotFoundError(failure)) return;
        error = { message: failure instanceof Error ? failure.message : String(failure), saved: true };
      }
    }
    this.prompts.set((all) => (all.some((item) => item.requestId === prompt.requestId) ? all : [...all, { ...prompt, error }]));
  }

  private close(requestId: string): void {
    this.prompts.set((all) => all.filter((prompt) => prompt.requestId !== requestId));
  }

  private setError(requestId: string, error: SshLoginError): void {
    this.prompts.set((all) => all.map((prompt) => (prompt.requestId === requestId ? { ...prompt, error } : prompt)));
  }
}
