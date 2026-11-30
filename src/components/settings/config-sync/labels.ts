// The desktop's row wording (ConfigSyncSettings.tsx: rowTitle, rowNotes, STATUS_COLORS).
import { PROVIDER_DISPLAY_NAMES } from '@todex/protocol/v2';
import type { useT } from '../../../i18n';
import type { ConfigSyncRow, ConfigSyncRowStatus } from '../../../session/configSyncView';
import type { TagTone } from '../../tag';

type Translate = ReturnType<typeof useT>;

/** The desktop's chip colours on the theme's tones. */
export const STATUS_TONES: Record<ConfigSyncRowStatus, TagTone> = {
  new: 'success',
  update: 'accent',
  same: 'default',
  targetChanged: 'warning',
  conflict: 'danger',
  blocked: 'default',
  targetOnly: 'default',
};

function providerName(group: string): string {
  const names: Partial<Record<string, string>> = PROVIDER_DISPLAY_NAMES;
  return names[group] ?? group;
}

/** The row title: what the item is, in the user's words. */
export function rowTitle(t: Translate, row: Pick<ConfigSyncRow, 'kind' | 'group' | 'label'>): string {
  switch (row.kind) {
    case 'agentProvider': return `${providerName(row.group)} · ${row.label}`;
    case 'sshSettings': return t('configSync.item.sshSettings');
    case 'outputFilter': return t('configSync.item.outputFilter');
    case 'agentLocal': return t('configSync.item.agentLocal');
    case 'historyCleanup': return t('configSync.item.historyCleanup');
    case 'instructionPreset': return t('configSync.item.instructionPreset', { name: row.label });
    case 'agentPreset': return t('configSync.item.agentPreset', { name: row.label });
    case 'cliInstructions': return t('configSync.item.cliInstructions', { cli: providerName(row.group) });
    case 'cliSetting': return t('configSync.item.cliSetting', { cli: providerName(row.group), key: row.label });
    case 'mcpServer': return `${providerName(row.group)} · ${row.label}`;
    case 'skill': return `${row.group === 'shared' ? t('configSync.sharedSkills') : providerName(row.group)} · ${row.label}`;
    case 'sshHost': return row.label;
  }
}

export type RowNote = { text: string; tone: 'muted' | 'warning' };

/** Why a row cannot sync, what overwriting means, and what may not carry over. */
export function rowNotes(t: Translate, row: ConfigSyncRow): RowNote[] {
  const notes: RowNote[] = [];
  const entry = row.entry;
  if (!entry) return [{ text: t('configSync.hint.targetOnly'), tone: 'muted' }];
  if (entry.blocked) {
    const detail = entry.blocked.detail ?? '';
    const text = entry.blocked.code === 'passwordAuth' ? t('configSync.block.passwordAuth')
      : entry.blocked.code === 'unknownIdentity' ? t('configSync.block.unknownIdentity', { path: detail })
        : t('configSync.block.missingKey', { fingerprint: detail });
    notes.push({ text, tone: 'muted' });
  }
  if (entry.status === 'targetChanged') notes.push({ text: t('configSync.hint.targetChanged'), tone: 'warning' });
  if (entry.status === 'conflict') notes.push({ text: t('configSync.hint.conflict'), tone: 'warning' });
  for (const warning of entry.warnings) {
    const text = warning === 'absolutePath' ? t('configSync.warning.absolutePath')
      : warning === 'skillFilesSkipped' ? t('configSync.warning.skillFilesSkipped')
        : t('configSync.warning.skillContentOnly');
    notes.push({ text, tone: 'warning' });
  }
  return notes;
}
