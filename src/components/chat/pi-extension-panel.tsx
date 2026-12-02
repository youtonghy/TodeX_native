import type { ExtensionEditorRequest, ExtensionNotice, ExtensionUiState } from '@todex/protocol/conversationRuntime';
import type { ProviderRuntimeState } from '@todex/protocol/v2';
import { memo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { t as translate, useT } from '../../i18n';
import { PI_NOTICE_LABELS, piExtensionPlainText, piPanelView, type PiPanelPlacement } from '../../session/piExtension';
import { Card } from '../card';
import { Icon } from '../icon';
import { notify, type NotifyStatus } from '../notify';
import { Text } from '../text';

const NOTICE_COLORS: Record<ExtensionNotice['level'], string> = { info: 'text-muted', warning: 'text-warning', error: 'text-destructive' };
const NOTICE_STATUS: Record<ExtensionNotice['level'], NotifyStatus> = { info: 'default', warning: 'warning', error: 'danger' };
/** The desktop's `max-h-52` and `max-h-32` scroll areas. */
const BODY_MAX_HEIGHT = 208;
const DRAFT_MAX_HEIGHT = 128;

/**
 * A live notice of a Pi extension as a toast (the desktop's toast in
 * `runtimeUpdateRef`): titled by its conversation and level, at most 300
 * characters of its plain text.
 */
export function toastExtensionNotice(conversationTitle: string | undefined, notice: ExtensionNotice): void {
  notify({
    status: NOTICE_STATUS[notice.level],
    title: translate('sess.piNoticeTitle', { conversation: conversationTitle || translate('sess.piConversation'), level: translate(PI_NOTICE_LABELS[notice.level]) }),
    description: piExtensionPlainText(notice.message).slice(0, 300),
  });
}

/** A header row that shows and hides what follows it (the desktop panel's `Disclosure`). */
function Fold({ label, open, onToggle, children }: { label: ReactNode; open: boolean; onToggle: () => void; children?: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      className="min-w-0 flex-1 flex-row items-center gap-2"
    >
      {children}
      <View className="min-w-0 flex-1">{label}</View>
      <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-muted" />
    </Pressable>
  );
}

export type PiExtensionPanelProps = {
  extensionUi: ExtensionUiState;
  placement: PiPanelPlacement;
  providerRuntime?: ProviderRuntimeState;
  /** Only a live editor request the user has not handled yet. */
  editorRequest?: ExtensionEditorRequest | null;
  onReplaceEditor?: (request: ExtensionEditorRequest) => void;
  onDismissEditor?: (request: ExtensionEditorRequest) => void;
  /** Without it (the agent does not report `runtimeStop`) the stop button stays disabled. */
  onStopRuntime?: () => void;
  stopping?: boolean;
  connected?: boolean;
  className?: string;
};

/**
 * What Pi extensions show beside the composer (the desktop's
 * `PiExtensionPanel`), laid out for a phone: one line with the title and the
 * run state that unfolds to the statuses, text widgets and the notice log,
 * a stop button while the background run is up, and the extension's draft
 * suggestion, which stays unfolded. Above the composer it shows everything;
 * below it only the widgets placed there. Toasts, draft writes and commands
 * belong to the caller.
 */
export const PiExtensionPanel = memo(function PiExtensionPanel({
  extensionUi, placement, providerRuntime, editorRequest, onReplaceEditor, onDismissEditor, onStopRuntime, stopping = false, connected = true, className,
}: PiExtensionPanelProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const above = placement === 'aboveEditor';
  const request = above ? editorRequest ?? undefined : undefined;
  const view = piPanelView(extensionUi, placement, providerRuntime, Boolean(request));
  if (!view) return null;
  const meta = [
    view.running ? (connected ? t('pi.running') : t('pi.disconnected')) : '',
    view.stopped ? t('pi.stopped') : '',
    view.notices.length ? t('pi.noticeCount', { count: view.notices.length }) : '',
  ].filter(Boolean).join(' · ');

  return (
    <Card size="sm" className={`gap-2 ${className ?? ''}`} testID={`pi-extension-${placement}`}>
      <View className="flex-row items-center gap-2">
        <Fold
          open={open}
          onToggle={() => setOpen((value) => !value)}
          label={(
            <Text size="sm" numberOfLines={open ? undefined : 1}>
              <Text size="sm" className="font-medium">{view.title}</Text>
              {meta ? <Text size="sm" className="text-muted">{` · ${meta}`}</Text> : null}
            </Text>
          )}
        >
          <Icon name="extension-puzzle-outline" size={16} className={view.running ? 'text-primary' : 'text-muted'} />
        </Fold>
        {view.running ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={!connected || !onStopRuntime || stopping}
            accessibilityLabel={t('pi.stopAria')}
            onPress={onStopRuntime}
          >
            {t('pi.stop')}
          </Button>
        ) : null}
      </View>
      {open ? (
        <View className="gap-3 rounded-xl bg-background p-3">
          {view.statuses.length ? (
            <View className="gap-2" accessibilityLabel={t('pi.statusLabel')}>
              {view.statuses.map((status) => (
                <View key={status.key} className="flex-row gap-2">
                  <Text size="xs" className="w-24 text-muted">{piExtensionPlainText(status.key)}</Text>
                  <Text size="xs" className="min-w-0 flex-1" selectable>{piExtensionPlainText(status.text)}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {view.widgets.length ? (
            <ScrollView style={{ flexGrow: 0, maxHeight: BODY_MAX_HEIGHT }} nestedScrollEnabled accessibilityLabel={t('pi.widgetsLabel')}>
              <View className="gap-3">
                {view.widgets.map((widget) => (
                  <View key={widget.key} className="gap-1">
                    <Text size="xs" className="text-muted">{piExtensionPlainText(widget.key)}</Text>
                    <Text size="xs" className="font-mono" selectable>{piExtensionPlainText(widget.lines.join('\n'))}</Text>
                  </View>
                ))}
              </View>
            </ScrollView>
          ) : null}
          {view.notices.length ? (
            <View className="gap-1">
              <Fold
                open={noticesOpen}
                onToggle={() => setNoticesOpen((value) => !value)}
                label={<Text size="xs" className="text-muted">{t('pi.viewNotices', { count: view.notices.length })}</Text>}
              />
              {noticesOpen ? (
                <ScrollView style={{ flexGrow: 0, maxHeight: BODY_MAX_HEIGHT }} nestedScrollEnabled accessibilityLabel={t('pi.noticesLabel')}>
                  <View className="gap-3">
                    {view.notices.map((notice) => (
                      <View key={notice.eventId} className="gap-0.5">
                        <Text size="xs" className={NOTICE_COLORS[notice.level]}>{t(PI_NOTICE_LABELS[notice.level])}</Text>
                        <Text size="xs" selectable>{piExtensionPlainText(notice.message)}</Text>
                      </View>
                    ))}
                  </View>
                </ScrollView>
              ) : null}
            </View>
          ) : null}
          {view.empty ? <Text size="xs" className="text-muted">{view.running ? t('pi.waitingMessages') : t('pi.historyKept')}</Text> : null}
          {view.stopReason ? <Text size="xs" className="text-muted">{view.stopReason}</Text> : null}
        </View>
      ) : null}
      {request ? (
        <View className="gap-2 rounded-xl bg-background p-3" accessibilityLabel={t('pi.draftSuggestion')}>
          <Text size="sm" className="font-medium">{t('pi.replaceDraftTitle')}</Text>
          <Text size="xs" className="text-muted">{t('pi.replaceDraftHint')}</Text>
          <ScrollView style={{ flexGrow: 0, maxHeight: DRAFT_MAX_HEIGHT }} nestedScrollEnabled>
            <Text size="sm" selectable>{piExtensionPlainText(request.text) || t('pi.clearDraft')}</Text>
          </ScrollView>
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={!onReplaceEditor} onPress={() => onReplaceEditor?.(request)}>{t('pi.replaceDraft')}</Button>
            <Button size="sm" variant="ghost" disabled={!onDismissEditor} onPress={() => onDismissEditor?.(request)}>{t('common.cancel')}</Button>
          </View>
        </View>
      ) : null}
    </Card>
  );
});
