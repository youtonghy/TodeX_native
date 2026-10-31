import { Chip } from 'heroui-native';
import { useT, type MessageKey } from '../../i18n';
import { isPaired, type BackendProfile } from '../../session/backends';
import type { LinkPhase } from '../../session/link';
import { useLinkStatus } from '../../session/useLinks';

const PHASES: Record<LinkPhase, { key: MessageKey; color: 'success' | 'warning' | 'danger' | 'default' }> = {
  open: { key: 'conn.open', color: 'success' },
  connecting: { key: 'conn.connecting', color: 'default' },
  closed: { key: 'conn.closed', color: 'warning' },
  error: { key: 'conn.error', color: 'danger' },
  idle: { key: 'conn.idle', color: 'default' },
};

/** Pairing state for an unpaired backend, otherwise its connection state. */
export function ConnectionChip({ profile }: { profile: BackendProfile }) {
  const t = useT();
  const status = useLinkStatus(profile.id);
  if (!isPaired(profile)) {
    return <Chip size="sm" variant="soft" color="warning">{t('settings.backendUnpaired')}</Chip>;
  }
  const phase = PHASES[status.phase];
  return <Chip size="sm" variant="soft" color={phase.color}>{t(phase.key)}</Chip>;
}
