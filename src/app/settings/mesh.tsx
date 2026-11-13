import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { isMeshAddress, isMeshJoinCode, type MeshRelayRole } from '@todex/protocol/mesh';
import { Dialog } from '../../components/dialog';
import { Field } from '../../components/field';
import { relativeTime } from '../../components/format';
import { Icon } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Notice } from '../../components/notice';
import { useNotify } from '../../components/notify';
import { SettingsSection } from '../../components/settings/section';
import { SelectMenu } from '../../components/settings/select-menu';
import { Tag, type TagTone } from '../../components/tag';
import { Button, ButtonSpinner, ButtonText } from '../../components/ui/button';
import { Input, InputField } from '../../components/ui/input';
import { Switch } from '../../components/ui/switch';
import { Text } from '../../components/ui/text';
import { Textarea, TextareaInput } from '../../components/ui/textarea';
import { useT, type MessageKey } from '../../i18n';
import { meshGroups } from '../../session';
import { isPaired } from '../../session/backends';
import type { LinkPhase } from '../../session/link';
import type { MeshGroupView, MeshJoinView, MeshMemberView } from '../../session/meshGroups';
import { useBackends } from '../../session/useBackends';
import { useMeshGroups } from '../../session/useMeshGroups';
import { links } from '../../session/links';
import { useStore } from '../../session/store';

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
  | { kind: 'invite'; group: MeshGroupView }
  | { kind: 'addBackend'; group: MeshGroupView }
  | { kind: 'approve'; request: MeshJoinView }
  | { kind: 'remove'; group: MeshGroupView; member: MeshMemberView }
  | { kind: 'node'; group: MeshGroupView; member: MeshMemberView }
  | { kind: 'leave'; group: MeshGroupView };

export default function MeshGroupsScreen() {
  const t = useT();
  const { state, groups, joinRequests } = useMeshGroups();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { setDialog(null); setError(''); setBusy(false); };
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
                  prefix={<Icon name="phone-portrait-outline" size={20} className="text-muted-foreground" />}
                  title={request.deviceName}
                  description={`${request.verificationCode} · ${t('mesh.pendingDetail', { group: request.groupName, peer: request.peerAddress || '—' })}`}
                  suffix={(
                    <View className="flex-row gap-2">
                      <Button size="sm" variant="outline" onPress={() => { void meshGroups.rejectJoin(request).catch(() => undefined); }}>
                        <ButtonText>{t('mesh.reject')}</ButtonText>
                      </Button>
                      <Button size="sm" onPress={() => setDialog({ kind: 'approve', request })}>
                        <ButtonText>{t('mesh.approve')}</ButtonText>
                      </Button>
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
          <Button variant="outline" onPress={() => setDialog({ kind: 'join' })}><ButtonText>{t('mesh.join')}</ButtonText></Button>
          <Button variant="outline" onPress={() => setDialog({ kind: 'create' })}><ButtonText>{t('mesh.create')}</ButtonText></Button>
        </View>

        {groups.map((group) => (
          <SettingsSection
            key={group.groupId}
            title={group.name}
            hint={group.pending ? t('mesh.pendingRoster') : t('mesh.groupHint', { version: group.version })}
          >
            <View className="flex-row flex-wrap gap-2">
              <Button size="sm" variant="outline" isDisabled={group.pending || !group.invite} onPress={() => setDialog({ kind: 'invite', group })}>
                <ButtonText>{t('mesh.invite')}</ButtonText>
              </Button>
              <Button size="sm" variant="outline" isDisabled={group.pending} onPress={() => setDialog({ kind: 'addBackend', group })}>
                <ButtonText>{t('mesh.addBackend')}</ButtonText>
              </Button>
            </View>
            <ListGroup>
              {group.members.map((member) => (
                <MemberRow key={member.id} member={member} onSettings={() => setDialog({ kind: 'node', group, member })} onRemove={() => setDialog({ kind: 'remove', group, member })} />
              ))}
              <ListGroupItem
                title={t('mesh.leave')}
                description={t('mesh.leaveHint')}
                suffix={<Button size="sm" variant="outline" onPress={() => setDialog({ kind: 'leave', group })}><ButtonText>{t('mesh.leave')}</ButtonText></Button>}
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
                suffix={<Switch accessibilityLabel={t('mesh.useRelay')} value={state.relay} onToggle={() => meshGroups.setRelayEnabled(!state.relay)} />}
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
          actions={<Button onPress={close}><ButtonText>{t('mesh.recoverySaved')}</ButtonText></Button>}
        >
          <Text selectable className="font-mono text-sm text-foreground">
            {dialog.words.map((word, index) => `${index + 1}. ${word}`).join('   ')}
          </Text>
        </Dialog>
      ) : null}
      {dialog?.kind === 'join' ? <JoinDialog onClose={close} onJoin={(invite) => { close(); void meshGroups.joinGroup(invite); }} /> : null}
      {dialog?.kind === 'invite' ? <InviteDialog group={dialog.group} onClose={close} /> : null}
      {dialog?.kind === 'addBackend' ? (
        <AddBackendDialog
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
              <Button variant="outline" onPress={close}><ButtonText>{t('common.cancel')}</ButtonText></Button>
              <Button isDisabled={busy} onPress={() => run(() => meshGroups.approveJoin(dialog.request))}>
                {busy ? <ButtonSpinner /> : null}
                <ButtonText>{t('mesh.approve')}</ButtonText>
              </Button>
            </>
          )}
        >
          <Text selectable className="font-mono text-2xl font-semibold text-foreground">{dialog.request.verificationCode}</Text>
          <Text size="sm" className="text-muted-foreground">{dialog.request.deviceId}</Text>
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
              <Button variant="outline" onPress={close}><ButtonText>{t('common.cancel')}</ButtonText></Button>
              <Button
                variant="destructive"
                isDisabled={busy}
                onPress={() => run(() => (dialog.kind === 'remove'
                  ? meshGroups.removeMember(dialog.group.groupId, dialog.member.id)
                  : meshGroups.leaveGroup(dialog.group.groupId)))}
              >
                {busy ? <ButtonSpinner /> : null}
                <ButtonText>{dialog.kind === 'remove' ? t('mesh.remove') : t('mesh.leave')}</ButtonText>
              </Button>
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
  return (
    <ListGroupItem
      prefix={<Icon name={node ? 'server-outline' : 'phone-portrait-outline'} size={20} className="text-muted-foreground" />}
      title={member.self ? `${member.name} · ${t('mesh.thisDevice')}` : member.name}
      description={node ? (member.info?.urls[0] ?? member.id) : member.id}
      suffix={(
        <View className="flex-row flex-wrap items-center justify-end gap-1.5">
          {node ? (
            <>
              {member.via ? <Tag tone="accent">{t('mesh.viaRelay', { name: member.via })}</Tag> : null}
              <Tag tone={member.profileId ? phase.tone : 'default'}>{member.profileId ? t(phase.key) : t('mesh.nodeUnknown')}</Tag>
              {member.profileId && (member.phase === 'error' || member.phase === 'closed') ? (
                <Button size="sm" variant="outline" onPress={() => { if (member.profileId) meshGroups.retryNode(member.profileId); }}>
                  <ButtonText>{t('mesh.retry')}</ButtonText>
                </Button>
              ) : null}
              <Button size="icon" variant="ghost" accessibilityLabel={t('mesh.nodeSettings', { name: member.name })} onPress={onSettings}>
                <Icon name="settings-outline" size={18} className="text-muted-foreground" />
              </Button>
            </>
          ) : (
            <Tag tone={member.online ? 'success' : 'default'}>
              {member.online ? t('mesh.online') : member.lastSeen ? t('mesh.lastSeen', { when: relativeTime(member.lastSeen) }) : t('mesh.offline')}
            </Tag>
          )}
          {member.self ? null : (
            <Button size="icon" variant="ghost" accessibilityLabel={t('mesh.removeMember', { name: member.name })} onPress={onRemove}>
              <Icon name="trash-outline" size={18} className="text-muted-foreground" />
            </Button>
          )}
        </View>
      )}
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
      <Button size="sm" variant="outline" className="self-start" onPress={() => meshGroups.cancelJoin()}>
        <ButtonText>{t('common.cancel')}</ButtonText>
      </Button>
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
          <Button variant="outline" onPress={onClose}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button isDisabled={!valid || busy} onPress={() => onCreate(name)}>
            {busy ? <ButtonSpinner /> : null}
            <ButtonText>{t('mesh.create')}</ButtonText>
          </Button>
        </>
      )}
    >
      <Field label={t('mesh.groupName')} error={error}>
        <Input>
          <InputField value={name} onChangeText={setName} accessibilityLabel={t('mesh.groupName')} placeholder={t('mesh.groupNamePlaceholder')} />
        </Input>
      </Field>
    </Dialog>
  );
}

function JoinDialog({ onClose, onJoin }: { onClose: () => void; onJoin: (invite: string) => void }) {
  const t = useT();
  const [invite, setInvite] = useState('');
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('mesh.joinTitle')}
      description={t('mesh.joinHint')}
      actions={(
        <>
          <Button variant="outline" onPress={onClose}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button isDisabled={!invite.trim()} onPress={() => onJoin(invite)}><ButtonText>{t('mesh.join')}</ButtonText></Button>
        </>
      )}
    >
      <Textarea>
        <TextareaInput value={invite} onChangeText={setInvite} accessibilityLabel={t('mesh.inviteLabel')} placeholder={t('mesh.invitePlaceholder')} autoCapitalize="none" autoCorrect={false} className="font-mono text-sm" />
      </Textarea>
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
          <Button variant="outline" onPress={onClose}><ButtonText>{t('common.close')}</ButtonText></Button>
          <Button onPress={() => { void Clipboard.setStringAsync(group.invite).then(() => notify({ status: 'success', title: t('common.copied') })); }}>
            <ButtonText>{t('common.copy')}</ButtonText>
          </Button>
        </>
      )}
    >
      <Text selectable className="font-mono text-xs text-foreground">{group.invite}</Text>
    </Dialog>
  );
}

function AddBackendDialog({ busy, error, onClose, onAddPaired, onAddWithCode }: {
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
      title={t('mesh.addBackend')}
      description={mode === 'paired' ? t('mesh.addPairedHint') : t('mesh.addCodeHint')}
      actions={(
        <>
          <Button variant="outline" onPress={onClose}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button isDisabled={!canAdd || busy} onPress={() => (mode === 'paired' ? onAddPaired(selected) : onAddWithCode(url.trim(), code))}>
            {busy ? <ButtonSpinner /> : null}
            <ButtonText>{busy ? t('mesh.adding') : t('mesh.addBackend')}</ButtonText>
          </Button>
        </>
      )}
    >
      <SelectMenu
        label={t('mesh.addBackend')}
        value={mode}
        options={[{ id: 'paired', label: t('mesh.addPaired') }, { id: 'code', label: t('mesh.addWithCode') }]}
        onChange={setMode}
      />
      {mode === 'paired' ? (
        paired.length ? (
          <SelectMenu label={t('mesh.addPaired')} value={selected} options={paired.map((profile) => ({ id: profile.id, label: profile.name }))} onChange={setSelected} />
        ) : <Text size="sm" className="text-muted-foreground">{t('mesh.noPairedBackends')}</Text>
      ) : (
        <>
          <Field label={t('settings.serverUrl')}>
            <Input>
              <InputField value={url} onChangeText={setUrl} accessibilityLabel={t('settings.serverUrl')} placeholder="http://192.168.1.20:7345" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" />
            </Input>
          </Field>
          <Field label={t('mesh.joinCode')} hint={t('mesh.joinCodeHint')}>
            <Input>
              <InputField value={code} onChangeText={setCode} accessibilityLabel={t('mesh.joinCode')} placeholder="XXXX-XXXX-XXXX-XXXX" autoCapitalize="characters" autoCorrect={false} />
            </Input>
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
  onSave: (patch: { addresses: string[]; relay: MeshRelayRole; relayTarget: boolean }) => void;
}) {
  const t = useT();
  const [addresses, setAddresses] = useState<string[]>(member.addresses ?? []);
  const [draft, setDraft] = useState('');
  const [relay, setRelay] = useState<MeshRelayRole>(member.relay ?? 'allowed');
  const [relayTarget, setRelayTarget] = useState(member.relayTarget !== false);
  const candidate = draft.trim().replace(/\/+$/, '');
  const canAdd = isMeshAddress(candidate) && !addresses.includes(candidate) && addresses.length < 16;
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('mesh.nodeSettings', { name: member.name })}
      description={t('mesh.nodeSettingsHint')}
      actions={(
        <>
          <Button variant="outline" onPress={onClose}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button isDisabled={busy} onPress={() => onSave({ addresses, relay, relayTarget })}>
            {busy ? <ButtonSpinner /> : null}
            <ButtonText>{t('mesh.save')}</ButtonText>
          </Button>
        </>
      )}
    >
      <Text size="sm" className="font-medium text-foreground">{t('mesh.pinnedAddresses')}</Text>
      {addresses.map((address) => (
        <View key={address} className="flex-row items-center gap-2">
          <Text size="sm" className="flex-1 font-mono text-foreground" selectable>{address}</Text>
          <Button size="icon" variant="ghost" accessibilityLabel={t('mesh.removeAddress', { address })} onPress={() => setAddresses(addresses.filter((item) => item !== address))}>
            <Icon name="trash-outline" size={18} className="text-muted-foreground" />
          </Button>
        </View>
      ))}
      <View className="flex-row items-center gap-2">
        <Input className="flex-1">
          <InputField value={draft} onChangeText={setDraft} accessibilityLabel={t('mesh.newAddress')} placeholder="https://nas.example.net:7345" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" />
        </Input>
        <Button size="sm" variant="outline" isDisabled={!canAdd} onPress={() => { setAddresses([...addresses, candidate]); setDraft(''); }}>
          <ButtonText>{t('mesh.addAddress')}</ButtonText>
        </Button>
      </View>
      <Text size="sm" className="text-muted-foreground">{t('mesh.pinnedAddressesHint')}</Text>
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Text size="sm" className="font-medium text-foreground">{t('mesh.relayRole')}</Text>
          <Text size="sm" className="text-muted-foreground">{t('mesh.relayRoleHint')}</Text>
        </View>
        <SelectMenu
          label={t('mesh.relayRole')}
          value={relay}
          options={[{ id: 'preferred', label: t('mesh.relayPreferred') }, { id: 'allowed', label: t('mesh.relayAllowed') }, { id: 'denied', label: t('mesh.relayDenied') }]}
          onChange={setRelay}
        />
      </View>
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Text size="sm" className="font-medium text-foreground">{t('mesh.relayTarget')}</Text>
          <Text size="sm" className="text-muted-foreground">{t('mesh.relayTargetHint')}</Text>
        </View>
        <Switch accessibilityLabel={t('mesh.relayTarget')} value={relayTarget} onToggle={() => setRelayTarget(!relayTarget)} />
      </View>
      {error ? <Notice status="danger" title={error} /> : null}
    </Dialog>
  );
}
