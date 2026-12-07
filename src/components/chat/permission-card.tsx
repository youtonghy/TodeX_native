import type { RuntimePermission } from '@todex/protocol/conversationRuntime';
import { permissionForm, type PermissionAnswerData } from '@todex/protocol/permissionForm';
import { permissionActions, permissionDeviceGate, permissionPlanText, permissionRequestSummary, type PermissionOption } from '@todex/protocol/todex';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { pendingRequestOf } from '../../session/chat';
import { cameraRequestDetails, cardMinutes } from '../../session/agentCamera';
import { agentToolRequestTitle } from '../../session/notifications';
import { Icon } from '../icon';
import { CameraRequestAnswer } from './camera-request';
import { PermissionButtons, PermissionFormView, QuestionDeck } from './permission-answer';
import { Card } from '../card';
import { Text } from '../text';

function Mono({ children }: { children: string }) {
  return (
    <View className="rounded-md bg-surface px-2 py-1.5">
      <Text size="sm" className="font-mono" selectable>{children}</Text>
    </View>
  );
}

/**
 * A permission request above the composer (the desktop's
 * `PermissionRequestCard`): what will run, in full, and why the agent asked,
 * then the answer: buttons, a question deck or a form. Requests another
 * device must answer say where instead. A plan review folds to one line
 * while the user scrolls up through the plan (`folded`); the answer stays
 * mounted, so feedback being written survives the fold.
 */
export function PermissionCard({ backendId, conversationId, permission, deviceId, planHint, folded = false, onUnfold, onRespond }: {
  /** The backend the conversation is on: a camera card previews its cameras. */
  backendId: string;
  conversationId: string;
  permission: RuntimePermission;
  deviceId: string | undefined;
  /** A plan review's line under the title: what approving starts. */
  planHint?: string;
  /** Fold a plan review to its title bar (other requests ignore it). */
  folded?: boolean;
  onUnfold?: () => void;
  /** Settles once the backend took the answer (or refused it). */
  onRespond: (selection: boolean | PermissionOption, data?: PermissionAnswerData) => Promise<unknown>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const request = useMemo(() => pendingRequestOf(conversationId, permission), [conversationId, permission]);
  const form = useMemo(() => (request ? permissionForm(request) : null), [request]);
  const camera = useMemo(() => (request ? cameraRequestDetails(request) : undefined), [request]);
  if (!request) return null;
  const summary = permissionRequestSummary(request);
  const gate = permissionDeviceGate(request, deviceId);
  const actions = permissionActions(request);
  // `false` alone means the backend sent options this client cannot read.
  const unreadable = actions.length === 1 && actions[0] === false;
  // Session-scoped requests (Pi extensions) are not a tool call.
  const fallback = permission.scope === 'session' ? t('chat.piPluginRequest') : request.title || t('chat.permissionApproval');
  // A plan review (Claude `ExitPlanMode`): the plan is the timeline row
  // above, so the card says what approving does instead of repeating it.
  const planReview = request.data.kind === 'plan' || permissionPlanText(request) !== undefined;
  const heading = planReview ? t('runStatus.planReviewTitle')
    : summary.command ? t('runStatus.runCommand')
    : summary.tool ? t('runStatus.useTool', { tool: summary.tool })
      : agentToolRequestTitle(request, t) ?? fallback;
  const select = (selection: boolean | PermissionOption, data?: PermissionAnswerData) => {
    setBusy(true);
    void onRespond(selection, data).finally(() => setBusy(false));
  };

  let answer;
  if (!gate.allowed) {
    answer = (
      <Text size="sm" className="text-muted">
        {gate.deviceNames.length ? t('runStatus.answerOnDevice', { devices: gate.deviceNames.join(', ') }) : t('runStatus.answerOnOtherDevice')}
      </Text>
    );
  } else if (unreadable) {
    answer = <Text size="sm" className="text-muted">{t('chat.permissionElsewhere')}</Text>;
  } else if (camera) {
    answer = <CameraRequestAnswer key={request.requestId} backendId={backendId} conversationId={conversationId} request={request} details={camera} onSelect={select} busy={busy} />;
  } else if (form?.mode === 'user_input' && !form.unsupported) {
    answer = <QuestionDeck key={request.requestId} request={request} form={form} onSelect={select} busy={busy} />;
  } else if (form) {
    answer = <PermissionFormView key={request.requestId} request={request} form={form} onSelect={select} busy={busy} />;
  } else {
    answer = <PermissionButtons key={request.requestId} request={request} onSelect={select} busy={busy} />;
  }

  const fold = planReview && folded;
  return (
    <Card size="sm" className="gap-3">
      {fold ? (
        <Pressable
          className="flex-row items-center gap-2"
          accessibilityRole="button"
          accessibilityLabel={t('runStatus.planShowApproval')}
          onPress={onUnfold}
        >
          <Icon name="document-text-outline" size={16} className="text-muted" />
          <Text className="min-w-0 flex-1 font-semibold" numberOfLines={1}>{heading}</Text>
          <Text size="sm" className="text-muted">{t('runStatus.planShowApproval')}</Text>
          <Icon name="chevron-up" size={16} className="text-muted" />
        </Pressable>
      ) : null}
      <View className={fold ? 'hidden' : 'gap-2'}>
        <View className="flex-row items-start gap-2">
          {planReview ? <Icon name="document-text-outline" size={16} className="mt-0.5 text-muted" />
            : camera ? <Icon name="camera-outline" size={16} className="mt-0.5 text-muted" />
            : summary.command ? <Icon name="terminal-outline" size={16} className="mt-0.5 text-muted" /> : null}
          <View className="min-w-0 flex-1">
            <Text className="font-semibold">{heading}</Text>
            {planReview ? <Text size="sm" className="text-muted">{planHint ?? t('runStatus.planReviewHint')}</Text>
              : camera ? <Text size="sm" className="text-muted">{t('camera.cardHint', { minutes: cardMinutes(camera.maxSeconds), frames: camera.maxFrames })}</Text>
              : summary.description ? <Text size="sm" className="text-muted">{summary.description}</Text> : null}
          </View>
          {summary.tool && summary.command ? <Text size="xs" className="rounded bg-surface px-1.5 py-0.5 font-mono text-muted">{summary.tool}</Text> : null}
        </View>
        {summary.reason ? (
          <View className="flex-row items-start gap-1.5 rounded-md bg-warning/10 px-2 py-1.5">
            <Icon name="shield-outline" size={14} className="mt-0.5 text-warning" />
            <Text size="sm" className="min-w-0 flex-1">
              {summary.safetyCheck ? <Text size="sm" className="font-semibold text-warning">{`${t('runStatus.safetyCheck')} · `}</Text> : null}
              {summary.reason}
              {summary.safetyCheck ? <Text size="sm" className="text-muted">{` ${t('runStatus.safetyCheckHint')}`}</Text> : null}
            </Text>
          </View>
        ) : null}
        {summary.host ? <Text size="xs" className="font-mono text-muted">{`${t('runStatus.host')}: ${summary.host}`}</Text> : null}
        {summary.command ? <Mono>{summary.command}</Mono> : null}
        {summary.cwd ? <Text size="xs" className="font-mono text-muted">{`${t('runStatus.cwd')}: ${summary.cwd}`}</Text> : null}
        {summary.paths ? <Mono>{summary.paths.join('\n')}</Mono> : null}
        {summary.input ? (
          <>
            <Text size="xs" className="text-muted">{t(summary.inputTruncated ? 'runStatus.inputTruncated' : 'runStatus.input')}</Text>
            <Mono>{summary.input}</Mono>
          </>
        ) : null}
        {summary.stdin ? (
          <>
            <Text size="xs" className="text-muted">{t('runStatus.stdin')}</Text>
            <Mono>{summary.stdin}</Mono>
          </>
        ) : null}
      </View>
      <View className={fold ? 'hidden' : undefined}>{answer}</View>
    </Card>
  );
}
