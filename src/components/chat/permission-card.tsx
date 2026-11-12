import { AGENT_SSH_HOST_GRANT_KIND } from '@todex/protocol/ssh';
import { DESKTOP_BROWSER_ACTION_KIND, DESKTOP_BROWSER_GRANT_KIND } from '@todex/protocol/agentDesktop';
import type { RuntimePermission } from '@todex/protocol/conversationRuntime';
import { permissionForm, type PermissionAnswerData } from '@todex/protocol/permissionForm';
import { permissionActions, permissionDeviceGate, permissionRequestSummary, type PendingRequest, type PermissionOption } from '@todex/protocol/todex';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { pendingRequestOf } from '../../session/chat';
import { Icon } from '../icon';
import { Card } from '../ui/card';
import { Text } from '../ui/text';
import { PermissionButtons, PermissionFormView, QuestionDeck } from './permission-answer';

type Translate = ReturnType<typeof useT>;

/** The backend titles its agent tool approvals (SSH host, desktop browser) in English: build them from the details (the desktop's `agentToolRequestTitle`). */
function agentToolRequestTitle(request: PendingRequest, t: Translate): string | undefined {
  const raw = request.data.details;
  const details: Record<string, unknown> = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const kind = request.data.kind;
  if (kind === AGENT_SSH_HOST_GRANT_KIND) {
    if (details.local === true) return t('agentSsh.localGrantTitle');
    if (text(details.host)) return t('agentSsh.hostGrantTitle', { host: text(details.host) });
  }
  if (kind === DESKTOP_BROWSER_GRANT_KIND && text(details.host)) return t('agentBrowser.grantTitle', { host: text(details.host) });
  if (kind === DESKTOP_BROWSER_ACTION_KIND && text(details.action)) return t('agentBrowser.actionTitle', { action: text(details.action) });
  return undefined;
}

function Mono({ children }: { children: string }) {
  return (
    <View className="rounded-md bg-muted px-2 py-1.5">
      <Text size="sm" className="font-mono" selectable>{children}</Text>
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
      <Text size="sm" className="text-muted-foreground">
        {gate.deviceNames.length ? t('runStatus.answerOnDevice', { devices: gate.deviceNames.join(', ') }) : t('runStatus.answerOnOtherDevice')}
      </Text>
    );
  } else if (unreadable) {
    answer = <Text size="sm" className="text-muted-foreground">{t('chat.permissionElsewhere')}</Text>;
  } else if (form?.mode === 'user_input' && !form.unsupported) {
    answer = <QuestionDeck key={request.requestId} request={request} form={form} onSelect={select} busy={busy} />;
  } else if (form) {
    answer = <PermissionFormView key={request.requestId} request={request} form={form} onSelect={select} busy={busy} />;
  } else {
    answer = <PermissionButtons key={request.requestId} request={request} onSelect={select} busy={busy} />;
  }

  return (
    <Card size="sm" className="gap-3">
      <View className="gap-2">
        <View className="flex-row items-start gap-2">
          {summary.command ? <Icon name="terminal-outline" size={16} className="mt-0.5 text-muted-foreground" /> : null}
          <View className="min-w-0 flex-1">
            <Text className="font-semibold">{heading}</Text>
            {summary.description ? <Text size="sm" className="text-muted-foreground">{summary.description}</Text> : null}
          </View>
          {summary.tool && summary.command ? <Text size="xs" className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">{summary.tool}</Text> : null}
        </View>
        {summary.reason ? (
          <View className="flex-row items-start gap-1.5 rounded-md bg-warning/10 px-2 py-1.5">
            <Icon name="shield-outline" size={14} className="mt-0.5 text-warning" />
            <Text size="sm" className="min-w-0 flex-1">
              {summary.safetyCheck ? <Text size="sm" className="font-semibold text-warning">{`${t('runStatus.safetyCheck')} · `}</Text> : null}
              {summary.reason}
              {summary.safetyCheck ? <Text size="sm" className="text-muted-foreground">{` ${t('runStatus.safetyCheckHint')}`}</Text> : null}
            </Text>
          </View>
        ) : null}
        {summary.host ? <Text size="xs" className="font-mono text-muted-foreground">{`${t('runStatus.host')}: ${summary.host}`}</Text> : null}
        {summary.command ? <Mono>{summary.command}</Mono> : null}
        {summary.cwd ? <Text size="xs" className="font-mono text-muted-foreground">{`${t('runStatus.cwd')}: ${summary.cwd}`}</Text> : null}
        {summary.stdin ? (
          <>
            <Text size="xs" className="text-muted-foreground">{t('runStatus.stdin')}</Text>
            <Mono>{summary.stdin}</Mono>
          </>
        ) : null}
      </View>
      {answer}
    </Card>
  );
}
