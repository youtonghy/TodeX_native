import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Divider } from './ui/divider';
import { Text } from './ui/text';

/** Rows in one bordered card, divided by hairlines (what HeroUI's ListGroup drew). */
export function ListGroup({ children, className }: { children: ReactNode; className?: string }) {
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View className={`overflow-hidden rounded-xl border border-border bg-card ${className ?? ''}`}>
      {rows.map((row, index) => (
        <Fragment key={row.key ?? index}>
          {index > 0 ? <Divider className="ml-4" /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

/** A row: leading icon, title and description, trailing content; pressable when `onPress` is given. */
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
        {typeof title === 'string' ? <Text size="md" numberOfLines={1} className={titleClassName}>{title}</Text> : title}
        {typeof description === 'string' ? <Text size="sm" numberOfLines={2} className="text-muted-foreground">{description}</Text> : description}
      </View>
      {suffix}
    </>
  );
  const row = 'min-h-12 flex-row items-center gap-3 px-4 py-2.5';
  if (!onPress && !onLongPress) return <View className={row}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled) }}
      className={`${row} active:bg-accent web:hover:bg-accent ${disabled ? 'opacity-40' : ''}`}
    >
      {body}
    </Pressable>
  );
}
