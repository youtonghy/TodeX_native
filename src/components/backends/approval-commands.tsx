import * as Clipboard from 'expo-clipboard';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { iconSource } from '../icon';
import { Button } from '@todex/beui/beui/components/button';
import { Text } from '../text';

/** Default container name of `todexc up`, as on the desktop; the hint says to change it otherwise. */
const CONTAINER_NAME = 'todex';

/** The commands that approve this request on the backend host. */
export function approvalCommands(deployment: 'host' | 'container', code: string): string[] {
  const safe = /^[A-Za-z0-9-]+$/.test(code);
  if (deployment === 'container') {
    return ['todexc pair', ...(safe ? [`docker exec -u todex ${CONTAINER_NAME} todex-agentd pair approve ${code}`] : [])];
  }
  return safe ? [`todex-agentd pair approve ${code}`] : [];
}

export function ApprovalCommands({ commands }: { commands: string[] }) {
  const t = useT();
  return (
    <View className="gap-2">
      {commands.map((command) => (
        <View key={command} className="flex-row items-center gap-2 rounded-lg bg-surface px-3 py-2">
          <Text size="sm" className="flex-1 font-mono" selectable>{command}</Text>
          <Button size="icon" variant="ghost" accessibilityLabel={t('pair.copyCommand')} onPress={() => { void Clipboard.setStringAsync(command); }} icon={iconSource('copy-outline')} />
        </View>
      ))}
    </View>
  );
}
