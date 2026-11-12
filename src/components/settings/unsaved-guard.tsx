import { router, usePreventRemove } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { Dialog } from '../dialog';
import { Button, ButtonText } from '../ui/button';

/**
 * Keeps a settings page with unsaved edits open: leaving it (back button,
 * swipe) asks first. `leave` closes the page without asking, after a save.
 */
export function useUnsavedGuard(dirty: boolean): { dialog: ReactNode; leave: () => void } {
  const t = useT();
  const [pending, setPending] = useState<{ repeat: () => void } | null>(null);
  const [released, setReleased] = useState(false);
  const disablePrevention = usePreventRemove(dirty && !released, ({ repeat }) => setPending({ repeat }));
  const leave = useCallback(() => {
    setReleased(true);
    disablePrevention();
    if (router.canGoBack()) router.back();
  }, [disablePrevention]);
  const dialog = (
    <Dialog
      isOpen={pending !== null}
      onClose={() => setPending(null)}
      title={t('settingsPage.unsavedTitle')}
      description={t('settingsPage.unsavedBody')}
      actions={(
        <>
          <Button variant="ghost" size="sm" onPress={() => setPending(null)}><ButtonText>{t('settingsPage.keepEditing')}</ButtonText></Button>
          <Button
            variant="destructive"
            size="sm"
            onPress={() => {
              const current = pending;
              setPending(null);
              setReleased(true);
              current?.repeat();
            }}
          >
            <ButtonText>{t('settingsPage.discard')}</ButtonText>
          </Button>
        </>
      )}
    />
  );
  return { dialog, leave };
}
