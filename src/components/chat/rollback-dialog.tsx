import type { CheckpointFileChange, CheckpointPreview, RollbackMode } from '@todex/protocol/v2';
import { Button } from '@todex/beui/beui/components/button';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { Dialog } from '../dialog';
import { Spinner } from '../spinner';
import { Text } from '../text';

/** Paths listed per section; the rest is counted (the desktop's `LISTED`). */
const LISTED = 8;

const CHANGE_LABELS = {
  restore: 'chat.rollbackChange.restore',
  modify: 'chat.rollbackChange.modify',
  delete: 'chat.rollbackChange.delete',
} as const satisfies Record<CheckpointFileChange['change'], MessageKey>;

const SKIP_LABELS: Readonly<Record<string, MessageKey>> = {
  tooLarge: 'chat.rollbackSkip.tooLarge',
  nestedRepository: 'chat.rollbackSkip.nestedRepository',
};

/**
 * Confirms rolling the workspace back to a reply's checkpoint (the desktop's
 * `RollbackDialog`): loads what would change when it opens, says what the
 * mode does, and lists the files a rollback leaves alone. Confirm stays off
 * until the preview arrived and while the backend would refuse.
 */
export function RollbackDialog({ isOpen, onClose, mode, latest, load, onConfirm }: {
  isOpen: boolean;
  onClose: () => void;
  mode: RollbackMode;
  /** The conversation's latest reply: nothing of the conversation is undone. */
  latest: boolean;
  load: () => Promise<CheckpointPreview>;
  /** Resolves once the rollback finished (or failed and was reported). */
  onConfirm: () => Promise<unknown>;
}) {
  const t = useT();
  const [preview, setPreview] = useState<CheckpointPreview | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; });

  // Each opening starts from a fresh preview.
  const [shownOpen, setShownOpen] = useState(isOpen);
  if (isOpen !== shownOpen) {
    setShownOpen(isOpen);
    if (isOpen) {
      setPreview(null);
      setError('');
    }
  }
  useEffect(() => {
    if (!isOpen) return;
    let current = true;
    loadRef.current()
      .then((next) => { if (current) setPreview(next); })
      .catch((reason: unknown) => { if (current) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { current = false; };
  }, [isOpen]);

  const description = mode === 'fork'
    ? t('chat.rollbackForkBody')
    : latest ? t('chat.rollbackLatestBody') : t('chat.rollbackFilesOnlyBody');
  const blocked = preview?.blocked;

  return (
    <Dialog
      isOpen={isOpen}
      onClose={pending ? () => undefined : onClose}
      title={t('chat.rollbackTitle')}
      description={description}
      actions={(
        <>
          <Button variant="ghost" size="sm" disabled={pending} onPress={onClose}>{t('common.cancel')}</Button>
          <Button
            variant="destructive"
            size="sm"
            loading={pending}
            disabled={!preview || Boolean(blocked) || pending}
            onPress={() => {
              setPending(true);
              void onConfirm().finally(() => {
                setPending(false);
                onClose();
              });
            }}
          >
            {t('chat.rollbackConfirm')}
          </Button>
        </>
      )}
    >
      {error ? (
        <Text size="sm" className="text-destructive" accessibilityRole="alert">{t('chat.rollbackPreviewFailed', { message: error })}</Text>
      ) : !preview ? (
        <View className="flex-row items-center gap-2">
          <Spinner size="small" />
          <Text size="sm" className="text-muted">{t('chat.rollbackLoading')}</Text>
        </View>
      ) : (
        <>
          {blocked ? (
            <Text size="sm" className="text-destructive" accessibilityRole="alert">
              {t(blocked === 'running' ? 'chat.rollbackBlockedRunning' : 'chat.rollbackBlockedWorkspace')}
            </Text>
          ) : null}
          {preview.totalChanges === 0 ? (
            <Text size="sm" className="text-muted">{t('chat.rollbackNoChanges')}</Text>
          ) : (
            <PathList
              heading={t('chat.rollbackChanges', { count: preview.totalChanges })}
              total={preview.totalChanges}
              rows={preview.changes.map((change) => ({ path: change.path, label: t(CHANGE_LABELS[change.change] ?? 'chat.rollbackChange.modify') }))}
            />
          )}
          {preview.skippedCount > 0 ? (
            <PathList
              heading={t('chat.rollbackSkipped', { count: preview.skippedCount })}
              total={preview.skippedCount}
              rows={preview.skipped.map((file) => {
                const label = SKIP_LABELS[file.reason];
                return { path: file.path, label: label ? t(label) : file.reason };
              })}
            />
          ) : null}
        </>
      )}
    </Dialog>
  );
}

function PathList({ heading, total, rows }: { heading: string; total: number; rows: readonly { path: string; label: string }[] }) {
  const t = useT();
  const shown = rows.slice(0, LISTED);
  return (
    <View className="gap-1.5">
      <Text size="sm" className="font-medium">{heading}</Text>
      <View className="gap-1 rounded-xl border border-border px-3 py-2">
        {shown.map((row) => (
          <View key={row.path} className="flex-row items-center justify-between gap-3">
            <Text size="xs" className="min-w-0 flex-1 font-mono text-muted" numberOfLines={1} ellipsizeMode="middle">{row.path}</Text>
            <Text size="xs" className="text-muted">{row.label}</Text>
          </View>
        ))}
        {total > shown.length ? <Text size="xs" className="text-muted">{t('chat.rollbackMore', { count: total - shown.length })}</Text> : null}
      </View>
    </View>
  );
}
