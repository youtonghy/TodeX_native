import type {
  HistoryCleanupPolicy,
  HistoryCleanupPolicyResponse,
  HistoryCleanupResult,
  NativeHistoryProvider,
  NativeHistoryProviderInfo,
  NativeHistorySession,
  V2ApiClient,
} from '@todex/protocol/v2';
import { t } from '../i18n';
import { createStore, type Store } from './store';

/*
 * One agent's own session history on the backend host, ported from the
 * desktop's `components/cleanup/NativeHistoryTab.tsx` and the shared parts in
 * `CleanupParts.tsx`: usage, the daemon's automatic cleanup (and Claude
 * Code's own retention setting), and the session list. Sessions a TodeX
 * conversation resumes, and running ones, cannot be removed.
 */

export type NativeHistoryApi = Pick<
  V2ApiClient,
  | 'listNativeHistoryProviders'
  | 'listNativeHistorySessions'
  | 'getNativeHistoryTranscript'
  | 'cleanupNativeHistory'
  | 'getNativeHistoryPolicy'
  | 'updateNativeHistoryPolicy'
  | 'runNativeHistoryPolicy'
  | 'updateClaudeNativeRetention'
>;

export const NATIVE_HISTORY_PROVIDERS: readonly NativeHistoryProvider[] = ['claude-code', 'pi', 'codex', 'grok-build', 'devin', 'omp'];

export function nativeHistoryProvider(value: string | undefined): NativeHistoryProvider | undefined {
  return NATIVE_HISTORY_PROVIDERS.find((provider) => provider === value);
}

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
export const AGE_OPTIONS = [7, 14, 30, 90, 180, 365];
export const CAPACITY_OPTIONS = [100 * MIB, 500 * MIB, GIB, 2 * GIB, 5 * GIB, 10 * GIB];
export const NATIVE_RETENTION_OPTIONS = [1, 3, 7, 14, 30, 90, 180, 365];

export function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

/** `YYYY-MM-DD HH:MM` in local time (Hermes' `toLocaleString` options vary by build); '' for none. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function pathName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** Saved values from another client may sit between the presets. */
export function withCurrent(options: readonly number[], current: number | null): number[] {
  return current == null || options.includes(current) ? [...options] : [...options, current].sort((a, b) => a - b);
}

/** Running, or resumed by a TodeX conversation: not selectable, never sent for cleanup. */
export const isLocked = (session: NativeHistorySession) => session.running || session.referencedBy.length > 0;

export type SessionSort = 'oldest' | 'newest' | 'largest';

/** The rows shown for a search and sort; without sizes the size sort falls back to oldest first. */
export function visibleSessions(sessions: readonly NativeHistorySession[], query: string, sort: SessionSort, sizes: boolean): NativeHistorySession[] {
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? sessions.filter((entry) => `${entry.title?.trim() || t('cleanup.untitledSession')} ${entry.cwd ?? ''} ${entry.id}`.toLowerCase().includes(needle))
    : sessions;
  const time = (entry: NativeHistorySession) => Date.parse(entry.updatedAt) || 0;
  return [...filtered].sort((a, b) => (
    sort === 'largest' && sizes ? (b.bytes ?? 0) - (a.bytes ?? 0) : sort === 'newest' ? time(b) - time(a) : time(a) - time(b)
  ));
}

/** The selected sessions that can be cleaned: still listed and not locked. */
export function chosenSessions(sessions: readonly NativeHistorySession[], selected: ReadonlySet<string>): NativeHistorySession[] {
  return sessions.filter((entry) => selected.has(entry.id) && !isLocked(entry));
}

/**
 * The policy a change saves. A policy without a threshold cannot stay
 * enabled (the backend refuses it), so dropping the last one turns it off.
 */
export function nextPolicy(policy: HistoryCleanupPolicy, patch: Partial<HistoryCleanupPolicy>): HistoryCleanupPolicy {
  const next = { ...policy, ...patch };
  if (next.maxAgeDays == null && next.maxTotalBytes == null) next.enabled = false;
  return next;
}

export const hasThreshold = (policy: HistoryCleanupPolicy | undefined) => Boolean(policy && (policy.maxAgeDays != null || policy.maxTotalBytes != null));

export type CleanupNotice = { status: 'success' | 'warning' | 'danger'; title: string };

export type CleanupLabels = {
  cleaned: 'cleanup.cleaned' | 'cleanup.sessionsCleaned';
  skipped: 'cleanup.skipped' | 'cleanup.sessionsSkipped';
};

const SESSION_LABELS: CleanupLabels = { cleaned: 'cleanup.sessionsCleaned', skipped: 'cleanup.sessionsSkipped' };

/** What a cleanup removed, and how much it skipped (the desktop's `reportCleanupResult`); sessions unless other labels are given. */
export function cleanupNotices(result: HistoryCleanupResult, labels: CleanupLabels = SESSION_LABELS): CleanupNotice[] {
  const notices: CleanupNotice[] = [];
  if (result.deleted.length > 0) {
    notices.push({ status: 'success', title: t(labels.cleaned, { count: result.deleted.length, size: formatStorageBytes(result.freedBytes) }) });
  } else if (result.skipped.length === 0) {
    notices.push({ status: 'success', title: t('cleanup.nothingToClean') });
  }
  if (result.skipped.length > 0) notices.push({ status: 'warning', title: t(labels.skipped, { count: result.skipped.length }) });
  return notices;
}

export type NativeHistoryState = {
  info?: NativeHistoryProviderInfo;
  sessions: NativeHistorySession[];
  totalBytes: number;
  measuredAt: string;
  policy?: HistoryCleanupPolicyResponse;
  loading: boolean;
  /** A policy or retention write, a policy run or a cleanup is under way. */
  busy?: 'policy' | 'retention' | 'run' | 'clean';
};

/** One agent's native history on one backend. Failures go to `notify`; a read that lands after a newer one, or after `dispose`, is dropped. */
export class NativeHistory {
  readonly state: Store<NativeHistoryState> = createStore<NativeHistoryState>({ sessions: [], totalBytes: 0, measuredAt: '', loading: true });
  private generation = 0;

  constructor(
    private readonly api: () => NativeHistoryApi | null,
    readonly provider: NativeHistoryProvider,
    private readonly notify: (notice: CleanupNotice) => void,
  ) {}

  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const api = this.api();
    if (!api) return;
    this.patch({ loading: true });
    try {
      const [providers, list, policy] = await Promise.all([
        api.listNativeHistoryProviders(),
        api.listNativeHistorySessions(this.provider),
        api.getNativeHistoryPolicy(this.provider),
      ]);
      if (generation !== this.generation) return;
      this.patch({
        info: providers.providers.find((item) => item.provider === this.provider),
        sessions: list.sessions,
        totalBytes: list.totalBytes,
        measuredAt: list.measuredAt,
        policy,
      });
    } catch (error) {
      if (generation === this.generation) this.fail(error, 'cleanup.readFailed');
    } finally {
      if (generation === this.generation) this.patch({ loading: false });
    }
  }

  /** Saves a policy change; false when nothing was saved. */
  async savePolicy(patch: Partial<HistoryCleanupPolicy>): Promise<boolean> {
    const current = this.state.get().policy?.policy;
    const api = this.api();
    if (!current || !api || this.state.get().busy) return false;
    this.patch({ busy: 'policy' });
    try {
      const saved = await api.updateNativeHistoryPolicy(this.provider, nextPolicy(current, patch));
      this.patch({ policy: saved });
      return true;
    } catch (error) {
      this.fail(error, 'cleanup.policySaveFailed');
      return false;
    } finally {
      this.patch({ busy: undefined });
    }
  }

  /** Runs the policy now (the caller asked first). */
  async runPolicy(): Promise<boolean> {
    const api = this.api();
    if (!api || !hasThreshold(this.state.get().policy?.policy) || this.state.get().busy) return false;
    this.patch({ busy: 'run' });
    try {
      this.report(await api.runNativeHistoryPolicy(this.provider));
      this.patch({ busy: undefined });
      await this.refresh();
      return true;
    } catch (error) {
      this.fail(error, 'cleanup.cleanFailed');
      return false;
    } finally {
      this.patch({ busy: undefined });
    }
  }

  /** Cleans the given sessions; locked or unknown ones are never sent. */
  async clean(ids: readonly string[]): Promise<boolean> {
    const api = this.api();
    const sessionIds = chosenSessions(this.state.get().sessions, new Set(ids)).map((entry) => entry.id);
    if (!api || !sessionIds.length || this.state.get().busy) return false;
    this.patch({ busy: 'clean' });
    try {
      this.report(await api.cleanupNativeHistory(this.provider, sessionIds));
      this.patch({ busy: undefined });
      await this.refresh();
      return true;
    } catch (error) {
      this.fail(error, 'cleanup.cleanFailed');
      return false;
    } finally {
      this.patch({ busy: undefined });
    }
  }

  /** Claude Code's own `cleanupPeriodDays`; null restores Claude's default. */
  async saveRetention(days: number | null): Promise<void> {
    const api = this.api();
    if (!api || this.state.get().busy) return;
    this.patch({ busy: 'retention' });
    try {
      const next = await api.updateClaudeNativeRetention(days);
      this.state.set((state) => (state.info
        ? { ...state, info: { ...state.info, native: { cleanupPeriodDays: next.cleanupPeriodDays, settingsPath: next.settingsPath } } }
        : state));
    } catch (error) {
      this.fail(error, 'cleanup.policySaveFailed');
    } finally {
      this.patch({ busy: undefined });
    }
  }

  dispose(): void {
    this.generation += 1;
  }

  private report(result: HistoryCleanupResult): void {
    for (const notice of cleanupNotices(result)) this.notify(notice);
  }

  private fail(error: unknown, fallback: 'cleanup.readFailed' | 'cleanup.policySaveFailed' | 'cleanup.cleanFailed'): void {
    this.notify({ status: 'danger', title: error instanceof Error ? error.message : t(fallback) });
  }

  private patch(patch: Partial<NativeHistoryState>): void {
    this.state.set((state) => ({ ...state, ...patch }));
  }
}
