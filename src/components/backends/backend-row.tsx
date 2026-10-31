import { Chip, ListGroup } from 'heroui-native';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { backendLabelColor, isPaired, type BackendProfile } from '../../session/backends';

/** A backend in a list: colour dot, name, address and pairing state. */
export function BackendRow({ profile, onPress }: { profile: BackendProfile; onPress: () => void }) {
  const t = useT();
  const paired = isPaired(profile);
  return (
    <ListGroup.Item onPress={onPress}>
      <ListGroup.ItemPrefix>
        <View className="size-3 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />
      </ListGroup.ItemPrefix>
      <ListGroup.ItemContent>
        <ListGroup.ItemTitle>{profile.name}</ListGroup.ItemTitle>
        <ListGroup.ItemDescription numberOfLines={1}>{profile.serverUrl}</ListGroup.ItemDescription>
      </ListGroup.ItemContent>
      <Chip size="sm" variant="soft" color={paired ? 'success' : 'warning'}>
        {paired ? t('settings.backendPaired') : t('settings.backendUnpaired')}
      </Chip>
      <ListGroup.ItemSuffix />
    </ListGroup.Item>
  );
}
