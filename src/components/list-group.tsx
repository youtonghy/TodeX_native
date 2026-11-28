import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useThemeColors } from './use-theme-colors';
import { Text } from './text';

/**
 * Rows in one rounded, bordered card divided by hairlines, as beUI Pro's
 * settings screen groups them.
 */
export function ListGroup({ children, className }: { children: ReactNode; className?: string }) {
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View className={`overflow-hidden rounded-3xl border border-border bg-background ${className ?? ''}`}>
      {rows.map((row, index) => (
        <Fragment key={row.key ?? index}>
          {index > 0 ? <View className="h-px bg-border" /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

/**
 * A row: leading icon, title and description, trailing content; the whole row
 * is the touch target when `onPress` is given, tinted while pressed. Text
 * wraps, so settings stay readable on a narrow phone (iPhone 13 mini); lists
 * of names and paths pass `truncate` for one title line and two description
 * lines. A wide control beside a description (a select, a model picker) passes
 * `wrapSuffix`: it moves under the text when both do not fit on one line, so
 * the description is not squeezed into a narrow column.
 */
export function ListGroupItem({ prefix, title, description, suffix, onPress, onLongPress, disabled, titleClassName, accessibilityLabel, truncate, wrapSuffix }: {
  prefix?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  suffix?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  titleClassName?: string;
  accessibilityLabel?: string;
  truncate?: boolean;
  wrapSuffix?: boolean;
}) {
  const text = (
    <View className={`min-w-0 gap-0.5 ${wrapSuffix ? 'grow basis-44' : 'flex-1'}`}>
      {typeof title === 'string' ? <Text numberOfLines={truncate ? 1 : undefined} className={`font-medium ${titleClassName ?? ''}`}>{title}</Text> : title}
      {typeof description === 'string' ? <Text size="sm" numberOfLines={truncate ? 2 : undefined} className="text-muted">{description}</Text> : description}
    </View>
  );
  const body = (
    <>
      {prefix ? <View className="items-center justify-center">{prefix}</View> : null}
      {wrapSuffix ? (
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-3.5 gap-y-2">
          {text}
          {suffix}
        </View>
      ) : (
        <>
          {text}
          {suffix}
        </>
      )}
    </>
  );
  const row = 'min-h-14 flex-row items-center gap-3.5 px-4 py-2.5';
  if (!onPress && !onLongPress) return <View className={row}>{body}</View>;
  return <PressableRow {...{ onPress, onLongPress, disabled, accessibilityLabel, row }}>{body}</PressableRow>;
}

/** Android draws the press with a native ripple on touch-down; elsewhere the `active:` fill (it waits for the JS thread). */
const RIPPLE = Platform.OS === 'android';

function PressableRow({ onPress, onLongPress, disabled, accessibilityLabel, row, children }: {
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  row: string;
  children: ReactNode;
}) {
  const [surface] = useThemeColors(['surface']);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled) }}
      android_ripple={RIPPLE ? { color: surface } : undefined}
      className={`${row} ${RIPPLE ? '' : 'active:bg-surface web:hover:bg-surface'} ${disabled ? 'opacity-40' : ''}`}
    >
      {children}
    </Pressable>
  );
}
