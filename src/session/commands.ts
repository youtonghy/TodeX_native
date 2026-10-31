import { t } from '../i18n';

export type ProtocolCommand = { id: string; type: string; payload: Record<string, unknown> };

export class ProtocolCommandError extends Error {
  constructor(
    message: string,
    readonly state: 'not-sent' | 'rejected' | 'unknown',
    readonly requestId: string,
    /** Backend error code (`CONFLICT`, …) when the server answered. */
    readonly code = '',
  ) {
    super(message);
    this.name = 'ProtocolCommandError';
  }
}

type PendingCommand = {
  message: ProtocolCommand;
  sent: boolean;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: Record<string, unknown>) => void;
  reject: (error: Error) => void;
};

const MAX_PENDING = 64;

/**
 * Requests over the v2 socket, answered by `server.result` / `server.error`
 * with the same id (the desktop's `session/protocolCommands.ts`). A command
 * waits only until its first send: one whose acknowledgement is lost is
 * never resent, since it may already have started a turn or changed files.
 */
export class ProtocolCommands {
  private readonly pending = new Map<string, PendingCommand>();

  /** `send` returns false while the socket cannot carry the command yet; it is retried by `flush()`. */
  constructor(private readonly send: (message: ProtocolCommand) => boolean) {}

  request(message: ProtocolCommand, timeoutMs = 15_000): Promise<Record<string, unknown>> {
    if (this.pending.has(message.id) || this.pending.size >= MAX_PENDING) {
      return Promise.reject(new ProtocolCommandError(t('proto.tooManyPending'), 'not-sent', message.id));
    }
    return new Promise((resolve, reject) => {
      const entry: PendingCommand = {
        message,
        sent: false,
        resolve,
        reject,
        timer: setTimeout(() => {
          if (!this.pending.delete(message.id)) return;
          reject(new ProtocolCommandError(
            entry.sent ? t('proto.unconfirmed') : t('proto.sendTimeout'),
            entry.sent ? 'unknown' : 'not-sent',
            message.id,
          ));
        }, timeoutMs),
      };
      this.pending.set(message.id, entry);
      this.sendUnsent(entry);
    });
  }

  /** Command type of a request still awaiting its answer. */
  typeOf(id: string): string | undefined {
    return this.pending.get(id)?.message.type;
  }

  resolve(id: string, result: Record<string, unknown>): boolean {
    const entry = this.take(id);
    if (!entry) return false;
    entry.resolve(result);
    return true;
  }

  reject(id: string, message: string, code = ''): boolean {
    const entry = this.take(id);
    if (!entry) return false;
    const uncertain = entry.message.type === 'conversation.control'
      && ['PROVIDER_UNAVAILABLE', 'IO_ERROR', 'INTERNAL_ERROR', 'EVENT_STREAM_CLOSED', 'CONTROL_OUTCOME_UNKNOWN'].includes(code);
    entry.reject(new ProtocolCommandError(message, uncertain ? 'unknown' : 'rejected', id, code));
    return true;
  }

  /** Sends what is still queued (the socket opened). */
  flush(): void {
    for (const entry of this.pending.values()) if (!entry.sent) this.sendUnsent(entry);
  }

  /** The socket dropped: sent commands have an unknown outcome; unsent ones keep waiting. */
  disconnect(): void {
    for (const [id, entry] of this.pending) {
      if (!entry.sent) continue;
      this.take(id);
      entry.reject(new ProtocolCommandError(t('proto.disconnectedBeforeAck'), 'unknown', id));
    }
  }

  dispose(): void {
    for (const [id, entry] of this.pending) {
      this.take(id);
      entry.reject(new ProtocolCommandError(t('proto.connectionClosed'), entry.sent ? 'unknown' : 'not-sent', id));
    }
  }

  private take(id: string): PendingCommand | undefined {
    const entry = this.pending.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
    }
    return entry;
  }

  private sendUnsent(entry: PendingCommand): void {
    try {
      entry.sent = this.send(entry.message);
    } catch (error) {
      this.take(entry.message.id);
      entry.reject(new ProtocolCommandError(error instanceof Error ? error.message : t('proto.sendFailed'), 'not-sent', entry.message.id));
    }
  }
}
