import { ListGroup } from 'heroui-native';
import { View } from 'react-native';
import { backendLabelColor, type BackendProfile } from '../../session/backends';
import { ConnectionChip } from './connection-chip';

/** A backend in a list: colour dot, name, address and connection state. */
export function BackendRow({ profile, onPress }: { profile: BackendProfile; onPress: () => void }) {
  return (
    <ListGroup.Item onPress={onPress}>
      <ListGroup.ItemPrefix>
        <View className="size-3 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />
      </ListGroup.ItemPrefix>
      <ListGroup.ItemContent>
        <ListGroup.ItemTitle>{profile.name}</ListGroup.ItemTitle>
        <ListGroup.ItemDescription numberOfLines={1}>{profile.serverUrl}</ListGroup.ItemDescription>
      </ListGroup.ItemContent>
      <ConnectionChip profile={profile} />
      <ListGroup.ItemSuffix />
    </ListGroup.Item>
  );
}
