import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Button, ButtonRoot } from '@todex/beui/beui/components/button';
import { iconSource } from '../icon';
import { Text } from '../text';
import { useT } from '../../i18n';

export type HomeWidgetControls = {
  canUp: boolean;
  canDown: boolean;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
  /** The width button's label (`2/4`); hidden without `onSize`. */
  sizeLabel?: string;
  onSize?: () => void;
  /** A conversation card's compact switch; hidden when undefined. */
  compact?: boolean;
  onCompact?: () => void;
};

/**
 * One card of the home page. Its title shows above the content unless the
 * content titles itself (`titled`); while customizing, the frame turns
 * dashed and the title row carries move, width, compact and remove buttons.
 * `flush` content (the task rows) runs to the card's edges. A card with
 * `action` has a button beside its title (the usage cards open the usage
 * statistics).
 */
export function HomeWidget({ title, name = title, count, titled = false, flush = false, className = 'bg-surface', bodyClassName, editing, controls, action, children }: {
  title: string;
  /** The card's name for the buttons' labels, when not its title. */
  name?: string;
  count?: number;
  titled?: boolean;
  flush?: boolean;
  className?: string;
  bodyClassName?: string;
  editing: boolean;
  controls: HomeWidgetControls;
  /** A button beside the title, hidden while customizing. */
  action?: { label: string; icon: Parameters<typeof iconSource>[0]; onPress: () => void };
  children: ReactNode;
}) {
  const t = useT();
  const showTitle = editing || !titled;
  return (
    <View className={`flex-1 overflow-hidden rounded-2xl border ${editing ? 'border-dashed border-primary/60' : 'border-border'} ${className}`}>
      {showTitle ? (
        // In a narrow card the buttons wrap under the title rather than squeezing it.
        <View className={`min-h-9 flex-row flex-wrap items-center gap-1 pt-2 ${flush ? 'px-5' : 'px-3'}`}>
          <View className="shrink grow basis-24 flex-row items-baseline gap-2">
            <Text size="sm" numberOfLines={1} className="shrink font-medium text-muted">{title}</Text>
            {count !== undefined ? <Text size="sm" className="text-muted">{count}</Text> : null}
          </View>
          {action && !editing ? (
            <Button size="icon" variant="ghost" accessibilityLabel={action.label} onPress={action.onPress} icon={iconSource(action.icon)} />
          ) : null}
          {editing ? (
            <View className="flex-row items-center">
              <Button size="icon" variant="ghost" disabled={!controls.canUp} accessibilityLabel={t('home.moveUp', { name })} onPress={controls.onUp} icon={iconSource('arrow-up')} />
              <Button size="icon" variant="ghost" disabled={!controls.canDown} accessibilityLabel={t('home.moveDown', { name })} onPress={controls.onDown} icon={iconSource('arrow-down')} />
              {controls.compact !== undefined && controls.onCompact ? (
                <Button
                  size="icon"
                  variant="ghost"
                  accessibilityLabel={t(controls.compact ? 'home.expandCard' : 'home.collapseCard', { name })}
                  onPress={controls.onCompact}
                  icon={iconSource(controls.compact ? 'chevron-down' : 'chevron-up')}
                />
              ) : null}
              {controls.onSize && controls.sizeLabel ? (
                <ButtonRoot size="icon" variant="ghost" accessibilityLabel={t('home.resize', { name })} onPress={controls.onSize}>
                  <Text size="xs" className="font-semibold text-muted">{controls.sizeLabel}</Text>
                </ButtonRoot>
              ) : null}
              <Button size="icon" variant="ghost" accessibilityLabel={t('home.remove', { name })} onPress={controls.onRemove} icon={iconSource('close')} />
            </View>
          ) : null}
        </View>
      ) : null}
      <View className={bodyClassName ?? (flush ? 'pt-1' : 'px-3 pb-3 pt-1')}>{children}</View>
    </View>
  );
}
