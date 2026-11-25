import { router } from 'expo-router';
import { useT } from '../../../i18n';
import { panelBackends } from '../../../session/panelBackend';
import { useBackends } from '../../../session/useBackends';
import { Icon } from '../../icon';
import { ListGroup, ListGroupItem } from '../../list-group';

/** The row that opens Config sync; it needs two backends to sync between. */
export function ConfigSyncEntry() {
  const t = useT();
  const enough = panelBackends(useBackends().profiles).length >= 2;
  return (
    <ListGroup>
      <ListGroupItem
        prefix={<Icon name="swap-vertical-outline" size={20} className="text-muted" />}
        title={t('configSync.title')}
        description={enough ? t('configSync.entryHint') : t('configSync.needTwoBackends')}
        disabled={!enough}
        onPress={() => router.push('/settings/config-sync')}
        suffix={<Icon name="chevron-forward" size={16} className="text-muted" />}
      />
    </ListGroup>
  );
}
