import { View } from 'react-native';
import { backendLabelColor, type BackendProfile } from '../../session/backends';
import { Icon } from '../icon';
import { ListGroupItem } from '../list-group';
import { ConnectionChip } from './connection-chip';

/** A backend in a list: colour dot, name, address and connection state. */
export function BackendRow({ profile, onPress }: { profile: BackendProfile; onPress: () => void }) {
  return (
    <ListGroupItem
      onPress={onPress}
      prefix={<View className="size-3 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />}
      title={profile.name}
      description={profile.serverUrl}
      suffix={
        <>
          <ConnectionChip profile={profile} />
          <Icon name="chevron-forward" size={16} className="text-muted-foreground" />
        </>
      }
    />
  );
}
