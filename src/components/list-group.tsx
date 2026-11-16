import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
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
 * is the touch target when `onPress` is given, tinted while pressed.
 */
export function ListGroupItem({ prefix, title, description, suffix, onPress, onLongPress, disabled, titleClassName, accessibilityLabel }: {
  prefix?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  suffix?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  titleClassName?: string;
  accessibilityLabel?: string;
}) {
  const body = (
    <>
      {prefix ? <View className="items-center justify-center">{prefix}</View> : null}
      <View className="min-w-0 flex-1 gap-0.5">
        {typeof title === 'string' ? <Text numberOfLines={1} className={`font-medium ${titleClassName ?? ''}`}>{title}</Text> : title}
        {typeof description === 'string' ? <Text size="sm" numberOfLines={2} className="text-muted">{description}</Text> : description}
      </View>
      {suffix}
    </>
  );
  const row = 'min-h-14 flex-row items-center gap-3.5 px-4 py-2.5';
  if (!onPress && !onLongPress) return <View className={row}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled) }}
      className={`${row} active:bg-surface web:hover:bg-surface ${disabled ? 'opacity-40' : ''}`}
    >
      {body}
    </Pressable>
  );
}
