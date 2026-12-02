import type { AgentPreset } from '@todex/protocol/v2';
import { View } from 'react-native';
import { presetAvatarTint } from '../../session/agentPresets';
import { Text } from '../text';

/**
 * A preset's avatar as a tinted initial: the hue and saturation of its stored
 * recipe, or the ones the desktop derives from its id. The desktop draws the
 * full animated avatar; the phone neither draws nor edits it, and keeps it
 * unchanged on save.
 */
export function AgentPresetBadge({ preset, size = 32 }: { preset: Pick<AgentPreset, 'id' | 'avatar' | 'name'>; size?: number }) {
  const { hue, saturation } = presetAvatarTint(preset);
  const initial = Array.from(preset.name.trim())[0]?.toUpperCase() ?? '?';
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="items-center justify-center rounded-full"
      style={{ width: size, height: size, backgroundColor: `hsl(${hue}, ${saturation}%, 52%)` }}
    >
      <Text size="sm" className="font-semibold" style={{ color: '#ffffff' }}>{initial}</Text>
    </View>
  );
}
