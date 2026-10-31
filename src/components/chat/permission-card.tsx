import type { RuntimePermission } from '@todex/protocol/conversationRuntime';
import { permissionActions, permissionDeviceGate, permissionRequestSummary, type PermissionOption } from '@todex/protocol/todex';
import { Button, Card, Typography } from 'heroui-native';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { pendingRequestOf } from '../../session/chat';

/** A tool permission waiting for an answer, with the options the backend offers. */
export function PermissionCard({ conversationId, permission, deviceId, onRespond }: {
  conversationId: string;
  permission: RuntimePermission;
  deviceId: string | undefined;
  onRespond: (selection: boolean | PermissionOption) => void;
}) {
  const t = useT();
  const request = pendingRequestOf(conversationId, permission);
  if (!request) return null;
  const summary = permissionRequestSummary(request);
  const gate = permissionDeviceGate(request, deviceId);
  const actions = permissionActions(request);
  // `false` alone means the backend sent options this client cannot read.
  const unreadable = actions.length === 1 && actions[0] === false;
  return (
    <Card variant="secondary">
      <Card.Body className="gap-2">
        <Card.Title>{request.title || summary.tool || t('chat.permissionApproval')}</Card.Title>
        {summary.description ? <Card.Description>{summary.description}</Card.Description> : null}
        {summary.command ? (
          <View className="rounded-md bg-surface px-2 py-1.5">
            <Typography.Code selectable>{summary.command}</Typography.Code>
          </View>
        ) : null}
        {summary.cwd ? <Card.Description>{`${t('runStatus.cwd')}: ${summary.cwd}`}</Card.Description> : null}
        {summary.reason ? <Card.Description>{summary.reason}</Card.Description> : null}
        {!gate.allowed ? <Card.Description>{t('chat.permissionOtherDevice', { devices: gate.deviceNames.join(', ') })}</Card.Description> : null}
        {unreadable ? <Card.Description>{t('chat.permissionElsewhere')}</Card.Description> : null}
      </Card.Body>
      {gate.allowed && !unreadable ? (
        <Card.Footer className="flex-row flex-wrap gap-2">
          {actions.map((action) => {
            if (typeof action === 'boolean') {
              return (
                <Button key={String(action)} size="sm" variant={action ? 'primary' : 'secondary'} onPress={() => onRespond(action)}>
                  {action ? t('runStatus.approve') : t('runStatus.reject')}
                </Button>
              );
            }
            const allow = action.kind === 'allow_once' || action.kind === 'allow_always';
            return (
              <Button
                key={action.optionId}
                size="sm"
                variant={allow ? 'primary' : action.kind === 'abort_turn' ? 'danger-soft' : 'secondary'}
                onPress={() => onRespond(action)}
              >
                {action.name}
              </Button>
            );
          })}
        </Card.Footer>
      ) : null}
    </Card>
  );
}
