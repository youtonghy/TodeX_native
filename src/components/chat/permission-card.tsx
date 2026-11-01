import type { RuntimePermission } from '@todex/protocol/conversationRuntime';
import { permissionActions, permissionDeviceGate, permissionRequestSummary, type PermissionOption } from '@todex/protocol/todex';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { Button, ButtonText } from '../ui/button';
import { Card } from '../ui/card';
import { Text } from '../ui/text';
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
    <Card size="sm" className="gap-3">
      <View className="gap-2">
        <Text className="font-semibold">{request.title || summary.tool || t('chat.permissionApproval')}</Text>
        {summary.description ? <Text size="sm" className="text-muted-foreground">{summary.description}</Text> : null}
        {summary.command ? (
          <View className="rounded-md bg-muted px-2 py-1.5">
            <Text size="sm" className="font-mono" selectable>{summary.command}</Text>
          </View>
        ) : null}
        {summary.cwd ? <Text size="sm" className="text-muted-foreground">{`${t('runStatus.cwd')}: ${summary.cwd}`}</Text> : null}
        {summary.reason ? <Text size="sm" className="text-muted-foreground">{summary.reason}</Text> : null}
        {!gate.allowed ? <Text size="sm" className="text-muted-foreground">{t('chat.permissionOtherDevice', { devices: gate.deviceNames.join(', ') })}</Text> : null}
        {unreadable ? <Text size="sm" className="text-muted-foreground">{t('chat.permissionElsewhere')}</Text> : null}
      </View>
      {gate.allowed && !unreadable ? (
        <View className="flex-row flex-wrap gap-2">
          {actions.map((action) => {
            if (typeof action === 'boolean') {
              return (
                <Button key={String(action)} size="sm" variant={action ? 'default' : 'secondary'} onPress={() => onRespond(action)}>
                  <ButtonText>{action ? t('runStatus.approve') : t('runStatus.reject')}</ButtonText>
                </Button>
              );
            }
            const allow = action.kind === 'allow_once' || action.kind === 'allow_always';
            return (
              <Button
                key={action.optionId}
                size="sm"
                variant={allow ? 'default' : action.kind === 'abort_turn' ? 'destructive' : 'secondary'}
                onPress={() => onRespond(action)}
              >
                <ButtonText>{action.name}</ButtonText>
              </Button>
            );
          })}
        </View>
      ) : null}
    </Card>
  );
}
