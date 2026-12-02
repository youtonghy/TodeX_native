import * as Clipboard from 'expo-clipboard';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { isShareableMeshAddress, isMeshJoinCode, parseMeshInvite, type MeshInvite, type MeshRelayRole } from '@todex/protocol/mesh';
import { Dialog } from '../../components/dialog';
import { Field } from '../../components/field';
import { relativeTime } from '../../components/format';
import { Icon, iconSource } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Notice } from '../../components/notice';
import { QrCode } from '../../components/qr-code';
import { useNotify } from '../../components/notify';
import { SettingsSection } from '../../components/settings/section';
import { SelectMenu } from '../../components/settings/select-menu';
import { Tag, type TagTone } from '../../components/tag';
import { useT, type MessageKey } from '../../i18n';
import { meshGroups } from '../../session';
import { isPaired } from '../../session/backends';
import type { LinkPhase } from '../../session/link';
import { isValidMemberName, type MeshGroupView, type MeshJoinView, type MeshMemberView } from '../../session/meshGroups';
import { useBackends } from '../../session/useBackends';
import { useMeshGroups } from '../../session/useMeshGroups';
import { links } from '../../session/links';
import { useStore } from '../../session/store';
import { Button } from '@todex/beui/beui/components/button';
import { Switch } from '@todex/beui/beui/components/switch';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { Text } from '../../components/text';
import { Input } from '@todex/beui/beui/components/input';
import { TextArea } from '../../components/text-area';

// Settings → Backend groups, the desktop's MeshGroupSettings
// (TodeX_backend docs/mesh-v1.md): create or join a group, approve devices
// that ask to join (approval also covers history), invite devices, add
// backends, a node's addresses and relay settings, remove members, leave.

const PHASES: Record<LinkPhase, { key: MessageKey; tone: TagTone }> = {
  open: { key: 'conn.open', tone: 'success' },
  connecting: { key: 'conn.connecting', tone: 'default' },
  closed: { key: 'conn.closed', tone: 'warning' },
  error: { key: 'conn.error', tone: 'danger' },
  idle: { key: 'conn.idle', tone: 'default' },
};

type DialogState =
  | { kind: 'create' }
  | { kind: 'recovery'; words: string[] }
  | { kind: 'join' }
  | { kind: 'scanned'; text: string; invite: MeshInvite }
  | { kind: 'invite'; group: MeshGroupView }
  | { kind: 'addBackend'; group: MeshGroupView }
  | { kind: 'approve'; request: MeshJoinView }
  | { kind: 'remove'; group: MeshGroupView; member: MeshMemberView }
  | { kind: 'node'; group: MeshGroupView; member: MeshMemberView }
  | { kind: 'leave'; group: MeshGroupView }
  | { kind: 'forgetLeaving'; group: MeshGroupView };

export default function MeshGroupsScreen() {
  const t = useT();
  const { state, groups, joinRequests } = useMeshGroups();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { setDialog(null); setError(''); setBusy(false); };

  // The scanner comes back here with the invite it read: ask before joining
  // (adjusting state on a changed param during render, not in an effect).
  const params = useLocalSearchParams<{ invite?: string }>();
  const [scannedInvite, setScannedInvite] = useState(params.invite);
  if (params.invite !== scannedInvite) {
    setScannedInvite(params.invite);
    if (params.invite) {
      try {
        setDialog({ kind: 'scanned', text: params.invite, invite: parseMeshInvite(params.invite) });
      } catch (failure) {
        // The scanner only sends invites that parse; a link could carry anything.
        setDialog({ kind: 'join' });
        setError(failure instanceof Error ? failure.message : t('mesh.actionFailed'));
      }
    }
  }
  /** Closes the confirmation and drops the param, so scanning the same code again asks again. */
  const closeScanned = () => {
    close();
    router.setParams({ invite: undefined });
  };
  /** Runs a dialog's action; its error stays in the dialog. */
  const run = (action: () => Promise<void>, after: () => void = close) => {
    setBusy(true);
    setError('');
    action().then(after, (failure: unknown) => {
      setError(failure instanceof Error ? failure.message : t('mesh.actionFailed'));
      setBusy(false);
    });
  };

  return (
    <>
      <Stack.Screen options={{ title: t('mesh.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4" keyboardShouldPersistTaps="handled">
        {joinRequests.length ? (
          <SettingsSection title={t('mesh.pendingTitle')} hint={t('mesh.pendingHint')}>
            <ListGroup>
              {joinRequests.map((request) => (
                <ListGroupItem
                  key={request.requestId}
                  prefix={<Icon name="phone-portrait-outline" size={20} className="text-muted" />}
                  title={request.deviceName}
                  description={`${request.verificationCode} · ${t('mesh.pendingDetail', { group: request.groupName, peer: request.peerAddress || '—' })}`}
                  suffix={(
                    <View className="flex-row gap-2">
                      <Button size="sm" variant="outline" onPress={() => { void meshGroups.rejectJoin(request).catch(() => undefined); }}>{t('mesh.reject')}</Button>
                      <Button size="sm" onPress={() => setDialog({ kind: 'approve', request })}>{t('mesh.approve')}</Button>
                    </View>
                  )}
                />
              ))}
            </ListGroup>
          </SettingsSection>
        ) : null}

        <JoinProgress />

        {groups.length === 0 ? (
          <Notice title={t('mesh.emptyTitle')} description={t('mesh.emptyHint')} />
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          <Button variant="outline" onPress={() => setDialog({ kind: 'join' })}>{t('mesh.join')}</Button>
          <Button variant="outline" onPress={() => setDialog({ kind: 'create' })}>{t('mesh.create')}</Button>
        </View>

        {groups.map((group) => group.leaving ? (
          // Leaving (the desktop's leaving group): the nodes that have not
          // confirmed the final roster, Retry, and giving up on them.
          <SettingsSection key={group.groupId} title={group.name} hint={t('mesh.leavingHint')}>
            <ListGroup>
              {group.leaving.pendingNodes.map((node) => (
                <ListGroupItem
                  key={node.id}
                  prefix={<Icon name="server-outline" size={20} className="text-muted" />}
                  title={node.name}
                  description={t('mesh.leavingNode')}
                  suffix={<Tag tone={PHASES[node.phase].tone}>{t(PHASES[node.phase].key)}</Tag>}
                />
              ))}
              <ListGroupItem
                title={t('mesh.leavingActions')}
                description={t('mesh.leavingActionsHint')}
                suffix={(
                  <View className="flex-row gap-2">
                    <Button size="sm" variant="outline" onPress={() => { void meshGroups.retryLeave(group.groupId).catch(() => undefined); }}>{t('mesh.retry')}</Button>
                    <Button size="sm" variant="outline" onPress={() => setDialog({ kind: 'forgetLeaving', group })}>{t('mesh.forgetLeaving')}</Button>
                  </View>
                )}
              />
            </ListGroup>
          </SettingsSection>
        ) : (
          <SettingsSection
            key={group.groupId}
            title={group.name}
            hint={group.pending ? t('mesh.pendingRoster') : t('mesh.groupHint', { version: group.version })}
          >
            <View className="flex-row flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={group.pending || !group.invite} onPress={() => setDialog({ kind: 'invite', group })}>{t('mesh.invite')}</Button>
              <Button size="sm" variant="outline" disabled={group.pending} onPress={() => setDialog({ kind: 'addBackend', group })}>{t('mesh.addBackend')}</Button>
            </View>
            <ListGroup>
              {group.members.map((member) => (
                <MemberRow key={member.id} member={member} onSettings={() => setDialog({ kind: 'node', group, member })} onRemove={() => setDialog({ kind: 'remove', group, member })} />
              ))}
              <ListGroupItem
                title={t('mesh.leave')}
                description={t('mesh.leaveHint')}
                suffix={<Button size="sm" variant="outline" onPress={() => setDialog({ kind: 'leave', group })}>{t('mesh.leave')}</Button>}
              />
            </ListGroup>
          </SettingsSection>
        ))}

        {groups.length ? (
          <SettingsSection title={t('mesh.thisDeviceSettings')}>
            <ListGroup>
              <ListGroupItem
                title={t('mesh.useRelay')}
                description={t('mesh.useRelayHint')}
                suffix={<Switch accessibilityLabel={t('mesh.useRelay')} checked={state.relay} onCheckedChange={() => meshGroups.setRelayEnabled(!state.relay)} />}
              />
            </ListGroup>
          </SettingsSection>
        ) : null}
      </ScrollView>

      {dialog?.kind === 'create' ? (
        <CreateDialog
          busy={busy}
          error={error}
          onClose={close}
          onCreate={(name) => run(async () => {
            const { recoveryWords } = await meshGroups.createGroup(name);
            setDialog({ kind: 'recovery', words: recoveryWords });
          }, () => { setBusy(false); })}
        />
      ) : null}
      {dialog?.kind === 'recovery' ? (
        <Dialog
          isOpen
          onClose={close}
          title={t('mesh.recoveryTitle')}
          description={t('mesh.recoveryHint')}
          actions={<Button onPress={close}>{t('mesh.recoverySaved')}</Button>}
        >
          {/* Three columns of numbered words: as one wrapping string, a narrow
              phone (iPhone 13 mini) left a number at a line's end and its
              word on the next. */}
          <View className="flex-row flex-wrap gap-y-1.5">
            {dialog.words.map((word, index) => (
              <View key={index} className="w-1/3 flex-row items-baseline gap-1">
                <Text size="xs" className="w-5 text-right font-mono text-muted">{index + 1}</Text>
                <Text selectable size="sm" className="shrink font-mono text-foreground">{word}</Text>
              </View>
            ))}
          </View>
        </Dialog>
      ) : null}
      {dialog?.kind === 'join' ? (
        <JoinDialog
          error={error}
          onClose={() => { close(); router.setParams({ invite: undefined }); }}
          onJoin={(invite) => { close(); void meshGroups.joinGroup(invite); }}
          // A beUI dialog has its own window on iOS, above the scanner's modal: close it first.
          onScan={() => { close(); router.push({ pathname: '/backends/scan', params: { from: 'mesh' } }); }}
        />
      ) : null}
      {dialog?.kind === 'scanned' ? (
        <Dialog
          isOpen
          onClose={closeScanned}
          title={t('mesh.scannedTitle', { name: dialog.invite.name || dialog.invite.groupId })}
          description={t('mesh.scannedHint', { count: dialog.invite.nodes.length })}
          actions={(
            <>
              <Button variant="outline" onPress={closeScanned}>{t('common.cancel')}</Button>
              <Button onPress={() => { const { text } = dialog; closeScanned(); void meshGroups.joinGroup(text); }}>{t('mesh.join')}</Button>
            </>
          )}
        >
          <Text size="sm" className="text-muted">{dialog.invite.nodes.map((node) => node.name).join(' · ')}</Text>
        </Dialog>
      ) : null}
      {dialog?.kind === 'invite' ? <InviteDialog group={dialog.group} onClose={close} /> : null}
      {dialog?.kind === 'addBackend' ? (
        <AddBackendDialog
          groupName={dialog.group.name}
          busy={busy}
          error={error}
          onClose={close}
          onAddPaired={(profileId) => run(() => meshGroups.addPairedBackend(dialog.group.groupId, profileId))}
          onAddWithCode={(url, code) => run(() => meshGroups.addBackendWithCode(dialog.group.groupId, url, code))}
        />
      ) : null}
      {dialog?.kind === 'node' ? (
        <NodeDialog
          member={dialog.member}
          busy={busy}
          error={error}
          onClose={close}
          onSave={(patch) => run(() => meshGroups.updateNode(dialog.group.groupId, dialog.member.id, patch))}
        />
      ) : null}
      {dialog?.kind === 'approve' ? (
        <Dialog
          isOpen
          onClose={close}
          title={t('mesh.approveTitle', { name: dialog.request.deviceName })}
          description={t('mesh.approveHint')}
          actions={(
            <>
              <Button variant="outline" onPress={close}>{t('common.cancel')}</Button>
              <Button disabled={busy} onPress={() => run(() => meshGroups.approveJoin(dialog.request))} loading={busy}>{t('mesh.approve')}</Button>
            </>
          )}
        >
          <Text selectable className="font-mono text-2xl font-semibold text-foreground">{dialog.request.verificationCode}</Text>
          <Text size="sm" className="text-muted">{dialog.request.deviceId}</Text>
          {error ? <Notice status="danger" title={error} /> : null}
        </Dialog>
      ) : null}
      {dialog?.kind === 'forgetLeaving' ? (
        <Dialog
          isOpen
          onClose={close}
          title={t('mesh.forgetLeavingTitle', { name: dialog.group.name })}
          description={t('mesh.forgetLeavingHint')}
          actions={(
            <>
              <Button variant="outline" onPress={close}>{t('common.cancel')}</Button>
              <Button variant="destructive" disabled={busy} onPress={() => run(() => meshGroups.forgetLeavingGroup(dialog.group.groupId))} loading={busy}>{t('mesh.forgetLeaving')}</Button>
            </>
          )}
        >
          {error ? <Notice status="danger" title={error} /> : null}
        </Dialog>
      ) : null}
      {dialog?.kind === 'remove' || dialog?.kind === 'leave' ? (
        <Dialog
          isOpen
          onClose={close}
          title={dialog.kind === 'remove' ? t('mesh.removeTitle', { name: dialog.member.name }) : t('mesh.leaveTitle', { name: dialog.group.name })}
          description={dialog.kind === 'remove'
            ? t(dialog.member.kind === 'node' ? 'mesh.removeNodeHint' : 'mesh.removeDeviceHint')
            : t(dialog.group.members.filter((member) => member.kind === 'device').length <= 1 ? 'mesh.dissolveHint' : 'mesh.leaveConfirmHint')}
          actions={(
            <>
              <Button variant="outline" onPress={close}>{t('common.cancel')}</Button>
              <Button variant="destructive" disabled={busy} onPress={() => run(() => (dialog.kind === 'remove'
                  ? meshGroups.removeMember(dialog.group.groupId, dialog.member.id)
                  : meshGroups.leaveGroup(dialog.group.groupId)))} loading={busy}>{dialog.kind === 'remove' ? t('mesh.remove') : t('mesh.leave')}</Button>
            </>
          )}
        >
          {error ? <Notice status="danger" title={error} /> : null}
        </Dialog>
      ) : null}
    </>
  );
}

function MemberRow({ member, onSettings, onRemove }: { member: MeshMemberView; onSettings: () => void; onRemove: () => void }) {
  const t = useT();
  const node = member.kind === 'node';
  const phase = PHASES[member.phase ?? 'idle'];
  // A pinned address first: what the node announces itself may be a private one (behind NAT).
  const detail = node ? (member.addresses?.[0] ?? member.info?.urls[0] ?? member.id) : member.id;
  return (
    <ListGroupItem
      prefix={<Icon name={node ? 'server-outline' : 'phone-portrait-outline'} size={20} className="text-muted" />}
      title={member.self ? `${member.name} · ${t('mesh.thisDevice')}` : member.name}
      // The status tags and Retry sit under the address, wrapping as needed: beside it,
      // they left an iPhone 13 mini a column a few characters wide for the name and address.
      description={(
        <View className="gap-1.5">
          <Text size="sm" className="text-muted">{detail}</Text>
          <View className="flex-row flex-wrap items-center gap-1.5">
            {node ? (
              <>
                <Tag tone={member.profileId ? phase.tone : 'default'}>{member.profileId ? t(phase.key) : t('mesh.nodeUnknown')}</Tag>
                {member.hub ? <Tag tone="success">{t('mesh.hub')}</Tag> : null}
                {member.via ? <Tag tone="accent">{t('mesh.viaRelay', { name: member.via })}</Tag> : null}
                {member.profileId && (member.phase === 'error' || member.phase === 'closed') ? (
                  <Button size="sm" variant="outline" onPress={() => { if (member.profileId) meshGroups.retryNode(member.profileId); }}>{t('mesh.retry')}</Button>
                ) : null}
              </>
            ) : (
              <Tag tone={member.online ? 'success' : 'default'}>
                {member.online ? t('mesh.online') : member.lastSeen ? t('mesh.lastSeen', { when: relativeTime(member.lastSeen) }) : t('mesh.offline')}
              </Tag>
            )}
          </View>
        </View>
      )}
      suffix={node || !member.self ? (
        <View className="flex-row items-center">
          {node ? <Button size="icon" variant="ghost" accessibilityLabel={t('mesh.nodeSettings', { name: member.name })} onPress={onSettings} icon={iconSource('settings-outline')} /> : null}
          {member.self ? null : (
            <Button size="icon" variant="ghost" accessibilityLabel={t('mesh.removeMember', { name: member.name })} onPress={onRemove} icon={iconSource('trash-outline')} />
          )}
        </View>
      ) : undefined}
    />
  );
}

function JoinProgress() {
  const t = useT();
  const progress = useStore(meshGroups.state, (state) => state.joinProgress);
  if (progress.status === 'idle') return null;
  if (progress.status === 'error') {
    return (
      <Notice status="danger" title={t('mesh.joinFailed')} description={progress.error} onClose={() => meshGroups.cancelJoin()} closeLabel={t('common.close')} />
    );
  }
  return (
    <Notice
      status="accent"
      title={progress.status === 'waiting' ? t('mesh.waitingApproval', { name: progress.nodeName }) : t('mesh.connecting')}
      description={progress.status === 'waiting' ? t('mesh.waitingApprovalHint') : undefined}
    >
      {progress.status === 'waiting' ? <Text selectable className="font-mono text-2xl font-semibold text-foreground">{progress.verificationCode}</Text> : null}
      <Button size="sm" variant="outline" className="self-start" onPress={() => meshGroups.cancelJoin()}>{t('common.cancel')}</Button>
    </Notice>
  );
}

function CreateDialog({ busy, error, onClose, onCreate }: { busy: boolean; error: string; onClose: () => void; onCreate: (name: string) => void }) {
  const t = useT();
  const [name, setName] = useState('');
  const valid = name.trim().length > 0 && name.trim().length <= 80;
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('mesh.createTitle')}
      description={t('mesh.createHint')}
      actions={(
        <>
          <Button variant="outline" onPress={onClose}>{t('common.cancel')}</Button>
          <Button disabled={!valid || busy} onPress={() => onCreate(name)} loading={busy}>{t('mesh.create')}</Button>
        </>
      )}
    >
      <Field label={t('mesh.groupName')} error={error}>
        <Input value={name} onChangeText={setName} accessibilityLabel={t('mesh.groupName')} placeholder={t('mesh.groupNamePlaceholder')} />
      </Field>
    </Dialog>
  );
}

function JoinDialog({ error, onClose, onJoin, onScan }: { error: string; onClose: () => void; onJoin: (invite: string) => void; onScan: () => void }) {
  const t = useT();
  const [invite, setInvite] = useState('');
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('mesh.joinTitle')}
      description={t('mesh.joinScanHint')}
      actions={(
        <>
          <Button variant="outline" onPress={onClose}>{t('common.cancel')}</Button>
          <Button disabled={!invite.trim()} onPress={() => onJoin(invite)}>{t('mesh.join')}</Button>
        </>
      )}
    >
      <Button variant="outline" onPress={onScan} startIcon={iconSource('qr-code-outline')}>{t('mesh.scanInvite')}</Button>
      <Text size="sm" className="text-muted">{t('mesh.orPasteInvite')}</Text>
      <TextArea value={invite} onChangeText={setInvite} accessibilityLabel={t('mesh.inviteLabel')} placeholder={t('mesh.invitePlaceholder')} autoCapitalize="none" autoCorrect={false} inputClassName="font-mono text-sm" />
      {error ? <Notice status="danger" title={error} /> : null}
    </Dialog>
  );
}

function InviteDialog({ group, onClose }: { group: MeshGroupView; onClose: () => void }) {
  const t = useT();
  const notify = useNotify();
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('mesh.inviteTitle', { name: group.name })}
      description={t('mesh.inviteHint')}
      actions={(
        <>
          <Button variant="outline" onPress={onClose}>{t('common.close')}</Button>
          <Button onPress={() => { void Clipboard.setStringAsync(group.invite).then(() => notify({ status: 'success', title: t('common.copied') })); }}>{t('common.copy')}</Button>
        </>
      )}
    >
      {group.inviteQr ? (
        <View className="items-center gap-2">
          <QrCode text={group.inviteQr.text} label={t('mesh.inviteQr')} size={240} />
          {group.inviteQr.trimmed ? <Text size="sm" className="text-center text-muted">{t('mesh.inviteQrTrimmed')}</Text> : null}
        </View>
      ) : null}
      <Text selectable className="font-mono text-xs text-foreground">{group.invite}</Text>
    </Dialog>
  );
}

function AddBackendDialog({ groupName, busy, error, onClose, onAddPaired, onAddWithCode }: {
  groupName: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onAddPaired: (profileId: string) => void;
  onAddWithCode: (url: string, code: string) => void;
}) {
  const t = useT();
  const { profiles } = useBackends();
  const statuses = useStore(links.statuses);
  // Paired point-to-point backends that are connected and support groups.
  const paired = profiles.filter((profile) => !profile.mesh && isPaired(profile)
    && statuses[profile.id]?.phase === 'open' && statuses[profile.id]?.version?.mesh === 1);
  const [mode, setMode] = useState<'paired' | 'code'>(paired.length ? 'paired' : 'code');
  const [selected, setSelected] = useState(paired[0]?.id ?? '');
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const canAdd = mode === 'paired' ? Boolean(selected) : /^https?:\/\//i.test(url.trim()) && isMeshJoinCode(code);
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('mesh.addBackendTitle', { name: groupName })}
      description={mode === 'paired' ? t('mesh.addPairedHint') : t('mesh.addCodeHint')}
      actions={(
        <>
          <Button variant="outline" onPress={onClose}>{t('common.cancel')}</Button>
          <Button disabled={!canAdd || busy} onPress={() => (mode === 'paired' ? onAddPaired(selected) : onAddWithCode(url.trim(), code))} loading={busy}>{busy ? t('mesh.adding') : t('mesh.addBackend')}</Button>
        </>
      )}
    >
      {/* The desktop's segmented control and radio cards: the narrow, centred
          selects this had cut a backend's name short on an iPhone 13 mini. */}
      <Tabs value={mode} onValueChange={(next) => { if (next === 'paired' || next === 'code') setMode(next); }} variant="segment">
        <TabsList>
          <TabsTrigger value="paired">{t('mesh.addPaired')}</TabsTrigger>
          <TabsTrigger value="code">{t('mesh.addWithCode')}</TabsTrigger>
        </TabsList>
      </Tabs>
      {mode === 'paired' ? (
        paired.length ? (
          <ListGroup>
            {paired.map((profile) => (
              <ListGroupItem
                key={profile.id}
                onPress={() => setSelected(profile.id)}
                accessibilityLabel={profile.name}
                title={profile.name}
                description={profile.serverUrl}
                suffix={profile.id === selected ? <Icon name="checkmark" size={18} className="text-primary" /> : undefined}
              />
            ))}
          </ListGroup>
        ) : <Text size="sm" className="text-muted">{t('mesh.noPairedBackends')}</Text>
      ) : (
        <>
          <Field label={t('settings.serverUrl')}>
            <Input value={url} onChangeText={setUrl} accessibilityLabel={t('settings.serverUrl')} placeholder="http://192.168.1.20:7345" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" />
          </Field>
          <Field label={t('mesh.joinCode')} hint={t('mesh.joinCodeHint')}>
            <Input value={code} onChangeText={setCode} accessibilityLabel={t('mesh.joinCode')} placeholder="XXXX-XXXX-XXXX-XXXX" autoCapitalize="characters" autoCorrect={false} />
          </Field>
        </>
      )}
      {error ? <Notice status="danger" title={error} /> : null}
    </Dialog>
  );
}

function NodeDialog({ member, busy, error, onClose, onSave }: {
  member: MeshMemberView;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (patch: { name?: string; addresses: string[]; relay: MeshRelayRole; relayTarget: boolean; hub: boolean }) => void;
}) {
  const t = useT();
  // The roster names the node for the whole group, in place of the name
  // the backend reported when it joined.
  const [name, setName] = useState(member.name);
  const trimmedName = name.trim();
  const nameValid = isValidMemberName(trimmedName);
  const [addresses, setAddresses] = useState<string[]>(member.addresses ?? []);
  const [draft, setDraft] = useState('');
  const [relay, setRelay] = useState<MeshRelayRole>(member.relay ?? 'allowed');
  const [relayTarget, setRelayTarget] = useState(member.relayTarget !== false);
  const [hub, setHub] = useState(member.hub === true);
  // A hub others cannot reach is no use: say so, but let the user decide.
  const reachable = addresses.length > 0 || Boolean(member.info?.urls.some(isShareableMeshAddress));
  const candidate = draft.trim().replace(/\/+$/, '');
  const canAdd = isShareableMeshAddress(candidate) && !addresses.includes(candidate) && addresses.length < 16;
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('mesh.nodeSettings', { name: member.name })}
      description={t('mesh.nodeSettingsHint')}
      actions={(
        <>
          <Button variant="outline" onPress={onClose}>{t('common.cancel')}</Button>
          <Button disabled={busy || !nameValid} onPress={() => onSave({ ...(trimmedName !== member.name ? { name: trimmedName } : {}), addresses, relay, relayTarget, hub })} loading={busy}>{t('mesh.save')}</Button>
        </>
      )}
    >
      <Field label={t('mesh.nodeName')} hint={nameValid ? t('mesh.nodeNameHint') : undefined} error={nameValid ? undefined : t('mesh.nodeNameInvalid')}>
        <Input value={name} onChangeText={setName} accessibilityLabel={t('mesh.nodeName')} error={!nameValid} />
      </Field>
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Text size="sm" className="font-medium text-foreground">{t('mesh.hub')}</Text>
          <Text size="sm" className="text-muted">{member.hubCapable ? t('mesh.hubHint') : t('mesh.hubUnsupported')}</Text>
        </View>
        <Switch accessibilityLabel={t('mesh.hub')} disabled={!member.hubCapable} checked={hub} onCheckedChange={() => setHub(!hub)} />
      </View>
      {hub && !reachable ? <Notice status="warning" title={t('mesh.hubNoAddress')} /> : null}
      <Text size="sm" className="font-medium text-foreground">{t('mesh.pinnedAddresses')}</Text>
      {addresses.map((address) => (
        <View key={address} className="flex-row items-center gap-2">
          <Text size="sm" className="flex-1 font-mono text-foreground" selectable>{address}</Text>
          <Button size="icon" variant="ghost" accessibilityLabel={t('mesh.removeAddress', { address })} onPress={() => setAddresses(addresses.filter((item) => item !== address))} icon={iconSource('trash-outline')} />
        </View>
      ))}
      <View className="flex-row items-center gap-2">
        <Input className="flex-1" value={draft} onChangeText={setDraft} accessibilityLabel={t('mesh.newAddress')} placeholder="https://nas.example.net:7345" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" />
        <Button size="sm" variant="outline" disabled={!canAdd} onPress={() => { setAddresses([...addresses, candidate]); setDraft(''); }}>{t('mesh.addAddress')}</Button>
      </View>
      <Text size="sm" className="text-muted">{t('mesh.pinnedAddressesHint')}</Text>
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Text size="sm" className="font-medium text-foreground">{t('mesh.relayRole')}</Text>
          <Text size="sm" className="text-muted">{hub ? t('mesh.relayRoleHub') : t('mesh.relayRoleHint')}</Text>
        </View>
        <SelectMenu
          label={t('mesh.relayRole')}
          value={hub ? 'preferred' : relay}
          isDisabled={hub}
          options={[{ id: 'preferred', label: t('mesh.relayPreferred') }, { id: 'allowed', label: t('mesh.relayAllowed') }, { id: 'denied', label: t('mesh.relayDenied') }]}
          onChange={setRelay}
        />
      </View>
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Text size="sm" className="font-medium text-foreground">{t('mesh.relayTarget')}</Text>
          <Text size="sm" className="text-muted">{t('mesh.relayTargetHint')}</Text>
        </View>
        <Switch accessibilityLabel={t('mesh.relayTarget')} checked={relayTarget} onCheckedChange={() => setRelayTarget(!relayTarget)} />
      </View>
      {error ? <Notice status="danger" title={error} /> : null}
    </Dialog>
  );
}
