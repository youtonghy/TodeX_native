import { View } from 'react-native';
import { useT } from '../../i18n';
import { todexBuildVersion } from '../../platform/app-version';
import { backendLabelColor, isPaired, type BackendProfile } from '../../session/backends';
import { useLinkStatus } from '../../session/useLinks';
import { isVersionMismatch } from '../../session/version';
import { Icon } from '../icon';
import { ListGroupItem } from '../list-group';
import { Tag } from '../tag';
import { Text } from '../ui/text';
import { ConnectionChip } from './connection-chip';

/**
 * A backend in a list: colour dot, name, address, and the desktop's chips
 * (`BackendConnectionSettings`): a version mismatch, paired or not, and
 * disabled or the connection state.
 */
export function BackendRow({ profile, onPress }: { profile: BackendProfile; onPress: () => void }) {
  const t = useT();
  const status = useLinkStatus(profile.id);
  const mismatch = isVersionMismatch(todexBuildVersion(), status.version?.version);
  return (
    <ListGroupItem
      onPress={onPress}
      prefix={<View className="size-3 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />}
      title={profile.name}
      description={
        <View className="gap-1.5">
          <Text variant="body-2" numberOfLines={1} className="text-text-secondary">{profile.serverUrl}</Text>
          <View className="flex-row flex-wrap gap-1.5">
            {mismatch ? <Tag tone="warning">{t('conn.versionMismatchShort')}</Tag> : null}
            {isPaired(profile) ? <Tag>{t('settings.backendPaired')}</Tag> : null}
            {profile.disabled ? <Tag>{t('settings.backendDisabled')}</Tag> : <ConnectionChip profile={profile} />}
          </View>
        </View>
      }
      suffix={<Icon name="chevron-forward" size={16} className="text-text-secondary" />}
    />
  );
}
