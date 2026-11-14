import type { RuntimePermission } from '@todex/protocol/conversationRuntime';
import { permissionForm, type PermissionAnswerData } from '@todex/protocol/permissionForm';
import { permissionActions, permissionDeviceGate, permissionRequestSummary, type PermissionOption } from '@todex/protocol/todex';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { pendingRequestOf } from '../../session/chat';
import { agentToolRequestTitle } from '../../session/notifications';
import { Icon } from '../icon';
import { Card } from '../ui/card';
import { Text } from '../ui/text';
import { PermissionButtons, PermissionFormView, QuestionDeck } from './permission-answer';

function Mono({ children }: { children: string }) {
  return (
    <View className="rounded-2lg bg-background-secondary-default px-2.5 py-1.5">
      <Text variant="body-2" className="font-mono text-text-primary" selectable>{children}</Text>
    </View>
  );
}

/**
 * A permission request above the composer (the desktop's
 * `PermissionRequestCard`): what will run, in full, and why the agent asked,
 * then the answer: buttons, a question deck or a form. Requests another
 * device must answer say where instead.
 */
export function PermissionCard({ conversationId, permission, deviceId, onRespond }: {
  conversationId: string;
  permission: RuntimePermission;
  deviceId: string | undefined;
  /** Settles once the backend took the answer (or refused it). */
  onRespond: (selection: boolean | PermissionOption, data?: PermissionAnswerData) => Promise<unknown>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const request = useMemo(() => pendingRequestOf(conversationId, permission), [conversationId, permission]);
  const form = useMemo(() => (request ? permissionForm(request) : null), [request]);
  if (!request) return null;
  const summary = permissionRequestSummary(request);
  const gate = permissionDeviceGate(request, deviceId);
  const actions = permissionActions(request);
  // `false` alone means the backend sent options this client cannot read.
  const unreadable = actions.length === 1 && actions[0] === false;
  // Session-scoped requests (Pi extensions) are not a tool call.
  const fallback = permission.scope === 'session' ? t('chat.piPluginRequest') : request.title || t('chat.permissionApproval');
  const heading = summary.command ? t('runStatus.runCommand')
    : summary.tool ? t('runStatus.useTool', { tool: summary.tool })
      : agentToolRequestTitle(request, t) ?? fallback;
  const select = (selection: boolean | PermissionOption, data?: PermissionAnswerData) => {
    setBusy(true);
    void onRespond(selection, data).finally(() => setBusy(false));
  };

  let answer;
  if (!gate.allowed) {
    answer = (
      <Text variant="body-2" tone="secondary">
        {gate.deviceNames.length ? t('runStatus.answerOnDevice', { devices: gate.deviceNames.join(', ') }) : t('runStatus.answerOnOtherDevice')}
      </Text>
    );
  } else if (unreadable) {
    answer = <Text variant="body-2" tone="secondary">{t('chat.permissionElsewhere')}</Text>;
  } else if (form?.mode === 'user_input' && !form.unsupported) {
    answer = <QuestionDeck key={request.requestId} request={request} form={form} onSelect={select} busy={busy} />;
  } else if (form) {
    answer = <PermissionFormView key={request.requestId} request={request} form={form} onSelect={select} busy={busy} />;
  } else {
    answer = <PermissionButtons key={request.requestId} request={request} onSelect={select} busy={busy} />;
  }

  return (
    <Card size="sm" className="gap-3 rounded-2xl border-border-button-default bg-background-primary-default shadow-card">
      <View className="gap-2">
        <View className="flex-row items-start gap-2">
          {summary.command ? <Icon name="terminal-outline" size={16} className="mt-0.5 text-foreground-icon-secondary" /> : null}
          <View className="min-w-0 flex-1">
            <Text variant="body" weight="semibold" className="text-text-primary">{heading}</Text>
            {summary.description ? <Text variant="body-2" tone="secondary">{summary.description}</Text> : null}
          </View>
          {summary.tool && summary.command ? <Text variant="caption-1" tone="secondary" className="rounded-md bg-background-secondary-default px-1.5 py-0.5 font-mono">{summary.tool}</Text> : null}
        </View>
        {summary.reason ? (
          <View className="flex-row items-start gap-1.5 rounded-2lg bg-warning/10 px-2.5 py-1.5">
            <Icon name="shield-outline" size={14} className="mt-0.5 text-warning" />
            <Text variant="body-2" className="min-w-0 flex-1 text-text-primary">
              {summary.safetyCheck ? <Text variant="body-2" weight="semibold" className="text-warning">{`${t('runStatus.safetyCheck')} · `}</Text> : null}
              {summary.reason}
              {summary.safetyCheck ? <Text variant="body-2" tone="secondary">{` ${t('runStatus.safetyCheckHint')}`}</Text> : null}
            </Text>
          </View>
        ) : null}
        {summary.host ? <Text variant="caption-1" tone="secondary" className="font-mono">{`${t('runStatus.host')}: ${summary.host}`}</Text> : null}
        {summary.command ? <Mono>{summary.command}</Mono> : null}
        {summary.cwd ? <Text variant="caption-1" tone="secondary" className="font-mono">{`${t('runStatus.cwd')}: ${summary.cwd}`}</Text> : null}
        {summary.stdin ? (
          <>
            <Text variant="caption-1" tone="secondary">{t('runStatus.stdin')}</Text>
            <Mono>{summary.stdin}</Mono>
          </>
        ) : null}
      </View>
      {answer}
    </Card>
  );
}
