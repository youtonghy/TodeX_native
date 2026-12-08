import { Stack } from 'expo-router';
import { ScrollView } from 'react-native';
import { Switch } from '@todex/beui/beui/components/switch';
import { Icon } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { SelectMenu } from '../../components/settings/select-menu';
import { Text } from '../../components/text';
import { useT, type MessageKey } from '../../i18n';
import { FEATURE_REQUIRES, preferences, useFeatureModes, type FeatureId, type FeatureMode } from '../../session/preferences';

/** `toggle` features live in the composer, not the list: they are only on or off. */
const FEATURES: { id: FeatureId; label: MessageKey; hint: MessageKey; icon: 'timer-outline' | 'terminal-outline' | 'list-outline' | 'time-outline'; toggle?: boolean }[] = [
  { id: 'scheduledConversations', label: 'schedule.feature', hint: 'settings.featureScheduleHint', icon: 'timer-outline', toggle: true },
  { id: 'terminal', label: 'sidebar.terminal', hint: 'settings.featureTerminalHint', icon: 'terminal-outline' },
  { id: 'kanban', label: 'sidebar.kanban', hint: 'settings.featureKanbanHint', icon: 'list-outline' },
  { id: 'arrange', label: 'sidebar.arrange', hint: 'settings.featureArrangeHint', icon: 'time-outline' },
];

/**
 * Settings → Features (the desktop's `FeatureSettings`): each optional
 * feature shown above the workspaces, folded under "More", or off. Saved on
 * this device.
 */
export default function FeaturesScreen() {
  const t = useT();
  const modes = useFeatureModes();
  const needsOff = (id: FeatureId) => {
    const needs = FEATURE_REQUIRES[id];
    return Boolean(needs && modes[needs] === 'off');
  };
  const options: { id: FeatureMode; label: string }[] = [
    { id: 'shown', label: t('settings.featureShown') },
    { id: 'folded', label: t('settings.featureFolded') },
    { id: 'off', label: t('settings.featureOff') },
  ];
  return (
    <>
      <Stack.Screen options={{ title: t('settings.features') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <ListGroup>
          {FEATURES.map(({ id, label, hint, icon, toggle }) => (needsOff(id) ? null : (
            <ListGroupItem
              key={id}
              prefix={<Icon name={icon} size={18} className="text-muted" />}
              title={t(label)}
              description={t(hint)}
              wrapSuffix={!toggle}
              suffix={toggle
                ? <Switch accessibilityLabel={t(label)} checked={modes[id] !== 'off'} onCheckedChange={() => preferences.setFeatureMode(id, modes[id] === 'off' ? 'shown' : 'off')} />
                : <SelectMenu label={t(label)} value={modes[id]} options={options} onChange={(mode) => preferences.setFeatureMode(id, mode)} />}
            />
          )))}
        </ListGroup>
        <Text size="sm" className="px-1 text-muted">{t('settings.featuresNote')}</Text>
      </ScrollView>
    </>
  );
}
