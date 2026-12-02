import { memo, useState } from 'react';
import { Button } from '@todex/beui/beui/components/button';
import { useT } from '../../i18n';
import { Notice } from '../notice';
import { useNotify } from '../notify';

/**
 * A send whose outcome is not confirmed yet (the desktop's
 * `ConversationRunStatus` for `submissionStatus` 'unknown'): says so above
 * the locked composer, and "Review history" reads the journal again to
 * settle it (`ChatSession.reconcile`).
 */
export const RunStatusCard = memo(function RunStatusCard({ onReview }: { onReview: () => Promise<void> }) {
  const t = useT();
  const notify = useNotify();
  const [reviewing, setReviewing] = useState(false);
  const review = () => {
    if (reviewing) return;
    setReviewing(true);
    onReview().catch((error: unknown) => {
      notify({ status: 'danger', title: error instanceof Error && error.message ? error.message : t('runStatus.recoverFailed') });
    }).finally(() => setReviewing(false));
  };
  return (
    <Notice status="warning" title={t('runStatus.unknown')} description={t('runStatus.unknownHint')}>
      <Button size="sm" variant="secondary" loading={reviewing} onPress={review}>{t('runStatus.review')}</Button>
    </Notice>
  );
});
