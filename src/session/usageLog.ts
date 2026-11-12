import { upsertUsageRecord } from '@todex/protocol/conversationRuntime';
import type { UsageRecord } from '@todex/protocol/mobileParity';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

const KEY = 'usage.records.v1';
/** Records kept per backend (the desktop keeps 2000 in all). */
export const USAGE_RECORD_LIMIT = 2000;
const SAVE_DELAY_MS = 2_000;

/**
 * Token usage of the conversations opened on this device, per backend, for
 * the home page (the desktop's `usageRecords`, saved locally too). The
 * backend keeps no usage totals, so conversations never opened here are not
 * counted. Private conversations are never recorded.
 */
export class UsageLog {
  readonly byBackend: Store<Record<string, UsageRecord[]>> = createStore<Record<string, UsageRecord[]>>({});
  private loaded: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  hydrate(): Promise<void> {
    this.loaded ??= this.kv.getJson(KEY).catch(() => null).then((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const stored: Record<string, UsageRecord[]> = {};
      for (const [backendId, list] of Object.entries(value)) {
        if (Array.isArray(list)) stored[backendId] = list.filter(isUsageRecord);
      }
      // Records added before the stored ones arrived are kept.
      this.byBackend.set((current) => {
        const merged = { ...stored };
        for (const [backendId, records] of Object.entries(current)) {
          merged[backendId] = records.reduce((list, record) => upsertUsageRecord(list, record, USAGE_RECORD_LIMIT), merged[backendId] ?? []);
        }
        return merged;
      });
    });
    return this.loaded;
  }

  /** The conversation's records as its runtime projects them; returns at once when nothing changed. */
  record(backendId: string, conversationId: string, records: readonly UsageRecord[], privateConversation: boolean): void {
    if (privateConversation || !records.length) return;
    const current = this.byBackend.get()[backendId] ?? [];
    let next = current;
    for (const record of records) {
      const stored = next.find((item) => item.id === record.id);
      // The runtime hands every record on each update: unchanged ones are skipped.
      if (stored && stored.updatedAt === record.updatedAt && stored.sequence === record.sequence && stored.conversationId === conversationId) continue;
      next = upsertUsageRecord(next, { ...record, conversationId }, USAGE_RECORD_LIMIT);
    }
    if (next === current) return;
    this.byBackend.set((all) => ({ ...all, [backendId]: next }));
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.kv.setJson(KEY, this.byBackend.get()).catch(() => undefined);
    }, SAVE_DELAY_MS);
  }
}

function isUsageRecord(value: unknown): value is UsageRecord {
  if (!value || typeof value !== 'object') return false;
  const record = Object.fromEntries(Object.entries(value));
  return typeof record.id === 'string' && typeof record.conversationId === 'string' && typeof record.updatedAt === 'number'
    && typeof record.inputTokens === 'number' && typeof record.outputTokens === 'number';
}
