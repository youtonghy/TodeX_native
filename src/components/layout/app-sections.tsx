import { router, useSegments, type Href } from 'expo-router';
import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { featureModeOf, preferences, useFeatureModes, useFeaturesMoreOpen, type FeatureId } from '../../session/preferences';
import { TreeRow } from '../conversations/conversation-row';
import { Icon } from '../icon';
import { Text } from '../text';

type Entry = { key: string; href: Href; icon: ComponentProps<typeof Icon>['name']; label: MessageKey; segment: string; feature?: FeatureId };

/** The desktop sidebar's primary entries, in its order (home, new, then the optional terminal, plan and schedule). */
const ENTRIES: readonly Entry[] = [
  { key: 'home', href: '/home', icon: 'home-outline', label: 'sidebar.home', segment: 'home' },
  { key: 'new', href: '/new', icon: 'add', label: 'sidebar.newConversation', segment: 'new' },
  { key: 'terminal', href: '/terminal', icon: 'terminal-outline', label: 'sidebar.terminal', segment: 'terminal', feature: 'terminal' },
  { key: 'kanban', href: '/kanban', icon: 'list-outline', label: 'sidebar.kanban', segment: 'kanban', feature: 'kanban' },
  { key: 'arrange', href: '/arrange', icon: 'time-outline', label: 'sidebar.arrange', segment: 'arrange', feature: 'arrange' },
];

function SectionRow({ icon, label, selected, onPress, expanded, trailing }: {
  icon: ComponentProps<typeof Icon>['name'];
  label: string;
  selected: boolean;
  onPress: () => void;
  expanded?: boolean;
  trailing?: ComponentProps<typeof Icon>['name'];
}) {
  return (
    <TreeRow depth={0} selected={selected} onPress={onPress} accessibilityLabel={label} expanded={expanded}>
      <View className="size-5 items-center justify-center">
        <Icon name={icon} size={18} className={selected ? 'text-foreground' : 'text-muted'} />
      </View>
      <Text size="sm" numberOfLines={1} className={`flex-1 font-medium ${selected ? 'text-foreground' : 'text-muted'}`}>{label}</Text>
      {trailing ? <Icon name={trailing} size={16} className="text-muted" /> : null}
    </TreeRow>
  );
}

/**
 * The entries above the workspaces (the desktop sidebar's primary nav), on
 * the phone's home list and in the wide layout's sidebar. The page shown
 * now is marked. Optional features follow Settings → Features: shown,
 * folded under "More" (a closed "More" stands in for the open page it
 * hides), or off.
 */
export function AppSections() {
  const t = useT();
  const segments = useSegments();
  const modes = useFeatureModes();
  const moreOpen = useFeaturesMoreOpen();
  const top = segments[0];
  const visible = (entry: Entry) => !entry.feature || featureModeOf(modes, entry.feature) === 'shown';
  const folded = ENTRIES.filter((entry) => entry.feature && featureModeOf(modes, entry.feature) === 'folded');
  const row = (entry: Entry) => (
    <SectionRow key={entry.key} icon={entry.icon} label={t(entry.label)} selected={top === entry.segment} onPress={() => router.push(entry.href)} />
  );
  return (
    <View>
      {ENTRIES.filter(visible).map(row)}
      {folded.length ? (
        <>
          <SectionRow
            icon="ellipsis-horizontal"
            label={t('sidebar.moreFeatures')}
            selected={!moreOpen && folded.some((entry) => top === entry.segment)}
            expanded={moreOpen}
            trailing={moreOpen ? 'chevron-down' : 'chevron-forward'}
            onPress={() => preferences.setFeaturesMoreOpen(!moreOpen)}
          />
          {moreOpen ? folded.map(row) : null}
        </>
      ) : null}
    </View>
  );
}
