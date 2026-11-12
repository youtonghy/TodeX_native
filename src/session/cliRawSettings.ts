import { isConflictError } from '@todex/protocol/connectionError';
import type { CliSettingsDocument, CliSettingsProvider, V2ApiClient } from '@todex/protocol/v2';
import type { MessageKey } from '../i18n';

/*
 * A CLI's settings file as text (the desktop's Raw file tab in
 * `components/cli/CliSettingsEditor.tsx`): hidden until revealed, since it
 * can hold keys and tokens; JSON is checked here, TOML and YAML by the
 * backend on save; the whole file is replaced with its revision.
 */

/** Why the hidden file may hold secrets (the desktop schema's `hints.rawHidden`). */
export const RAW_HIDDEN_HINT: Record<CliSettingsProvider, MessageKey> = {
  'claude-code': 'cliSettings.rawHiddenHint',
  codex: 'cliSettings.codex.rawHiddenHint',
  pi: 'cliSettings.pi.rawHiddenHint',
  'deepseek-harness': 'cliSettings.dsh.rawHiddenHint',
};

export function rawHint(format: CliSettingsDocument['format']): MessageKey {
  return format === 'toml' ? 'cliSettings.rawHintToml' : format === 'yaml' ? 'cliSettings.rawHintYaml' : 'cliSettings.rawHintJson';
}

/** Why JSON text cannot be saved as a settings file, or null when it can. */
export function rawObjectError(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? null : 'settings.json must contain a JSON object';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Only JSON files are checked on the phone; the backend checks TOML and YAML on save. */
export const rawError = (doc: CliSettingsDocument, text: string) => (doc.format === 'json' ? rawObjectError(text) : null);

export type RawSave =
  | { kind: 'saved'; doc: CliSettingsDocument }
  /** Someone else wrote the file: the latest document, the typed text kept for review. */
  | { kind: 'conflict'; doc: CliSettingsDocument };

/** Replaces the file; a stale revision (409) reads the latest document instead. */
export async function saveRawCliSettings(
  api: Pick<V2ApiClient, 'replaceCliSettings' | 'getCliSettings'>,
  provider: CliSettingsProvider,
  doc: CliSettingsDocument,
  text: string,
): Promise<RawSave> {
  try {
    return { kind: 'saved', doc: await api.replaceCliSettings(provider, doc.revision, text) };
  } catch (error) {
    if (!isConflictError(error)) throw error;
    return { kind: 'conflict', doc: await api.getCliSettings(provider) };
  }
}
