import type { ReactNode } from 'react';
import { Alert, AlertClose, AlertContent, AlertDescription, AlertIcon, AlertTitle, type AlertVariant } from '@todex/beui/beui/components/alert';

export type NoticeStatus = 'default' | 'accent' | 'success' | 'warning' | 'danger';

const VARIANTS: Record<NoticeStatus, AlertVariant> = {
  default: 'default',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'destructive',
};

/**
 * A status message on beUI's Alert: the status icon, an optional title, the
 * description, and any actions below it. It eases in when it appears; with
 * `onClose` it shows a close button and folds away before calling it.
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
  return (
    <Alert
      variant={VARIANTS[status]}
      open
      onOpenChange={(open) => { if (!open) onClose?.(); }}
      className={className}
    >
      <AlertIcon />
      <AlertContent className="gap-2">
        {title ? <AlertTitle>{title}</AlertTitle> : null}
        {description ? <AlertDescription>{description}</AlertDescription> : null}
        {children}
      </AlertContent>
      {onClose ? <AlertClose accessibilityLabel={closeLabel} /> : null}
    </Alert>
  );
}
