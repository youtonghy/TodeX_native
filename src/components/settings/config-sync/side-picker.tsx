import { View } from 'react-native';
import { useT } from '../../../i18n';
import type { BackendProfile } from '../../../session/backends';
import type { ConfigSyncIneligible, ConfigSyncSide } from '../../../session/configSync';
import { links } from '../../../session/links';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../../spinner';
import { Tag } from '../../tag';
import { Text } from '../../text';
import { SelectMenu } from '../select-menu';

/** One side's backend picker with what it has read (the desktop's `SidePicker`). */
export function SidePicker({ label, hint, side, blocked, profiles, disabled, onChange }: {
  label: string;
  hint: string;
  side: ConfigSyncSide;
  blocked: ConfigSyncIneligible;
  profiles: readonly BackendProfile[];
  disabled: boolean;
  onChange: (backendId: string) => void;
}) {
  const t = useT();
  const errors = side.snapshot?.errors ?? [];
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <Text className="font-medium">{label}</Text>
          <Text size="sm" className="text-muted">{hint}</Text>
        </View>
        <SelectMenu
          label={label}
          value={side.backendId}
          options={profiles.map((profile) => ({ id: profile.id, label: profile.name }))}
          onChange={onChange}
          isDisabled={disabled}
        />
      </View>
      <SideStatus side={side} blocked={blocked} />
      {errors.map((error) => (
        <Text key={`${error.category}:${error.scope}`} size="sm" className="text-destructive">
          {t('configSync.scopeReadFailed', { scope: error.scope, message: error.message })}
        </Text>
      ))}
    </View>
  );
}

function SideStatus({ side, blocked }: { side: ConfigSyncSide; blocked: ConfigSyncIneligible }) {
  const t = useT();
  if (blocked === 'unpaired') return <Tag tone="warning" className="self-start">{t('settings.backendUnpaired')}</Tag>;
  if (blocked === 'disconnected') {
    return (
      <View className="flex-row items-center gap-2">
        <Tag tone="warning">{t('configSync.disconnected')}</Tag>
        <Button size="sm" variant="ghost" onPress={() => links.connect(side.backendId)}>{t('settings.connect')}</Button>
      </View>
    );
  }
  if (side.loading) {
    return (
      <View className="flex-row items-center gap-2">
        <Spinner size="small" />
        <Text size="sm" className="text-muted">{t('configSync.reading')}</Text>
      </View>
    );
  }
  if (side.failure) return <Text size="sm" className="text-destructive">{side.failure}</Text>;
  if (!side.snapshot) return null;
  return <Text size="sm" className="text-muted">{t('configSync.itemCount', { count: side.snapshot.items.length })}</Text>;
}
