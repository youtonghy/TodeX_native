import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';
import { Alert, AlertText } from './ui/alert';
import { Button } from './ui/button';
import { Icon } from './icon';

export type NoticeStatus = 'default' | 'accent' | 'success' | 'warning' | 'danger';

const STATUS: Record<NoticeStatus, { icon: ComponentProps<typeof Icon>['name']; frame: string; tint: string }> = {
  default: { icon: 'information-circle-outline', frame: '', tint: 'text-muted-foreground' },
  accent: { icon: 'information-circle', frame: 'border-primary/40', tint: 'text-foreground' },
  success: { icon: 'checkmark-circle-outline', frame: 'border-success/40', tint: 'text-success' },
  warning: { icon: 'warning-outline', frame: 'border-warning/40', tint: 'text-warning' },
  danger: { icon: 'alert-circle-outline', frame: '', tint: 'text-destructive' },
};

/**
 * A status message on gluestack's Alert: an icon in the status colour, an
 * optional title, the description, and any actions below it.
 */
export function Notice({ status = 'default', title, description, children, onClose, closeLabel, className }: {
  status?: NoticeStatus;
  title?: ReactNode;
  description?: ReactNode;
  /** Actions or extra content under the text. */
  children?: ReactNode;
  /** Shows a close button. */
  onClose?: () => void;
  closeLabel?: string;
  className?: string;
}) {
  const { icon, frame, tint } = STATUS[status];
  return (
    <Alert variant={status === 'danger' ? 'destructive' : 'default'} className={`items-start gap-2.5 px-3 py-2.5 ${frame} ${className ?? ''}`}>
      <Icon name={icon} size={18} className={`mt-px ${tint}`} />
      <View className="min-w-0 flex-1 gap-2">
        {title || description ? (
          <View className="gap-0.5">
            {title ? <AlertText className="font-semibold">{title}</AlertText> : null}
            {description ? (
              <AlertText className={`font-normal ${status === 'danger' ? '' : 'text-muted-foreground'}`}>{description}</AlertText>
            ) : null}
          </View>
        ) : null}
        {children}
      </View>
      {onClose ? (
        <Button size="icon" variant="ghost" className="-my-1.5 -mr-1.5" accessibilityLabel={closeLabel} onPress={onClose}>
          <Icon name="close" size={16} className="text-muted-foreground" />
        </Button>
      ) : null}
    </Alert>
  );
}
