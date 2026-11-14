import type { CatalogScope, McpServerConfig, ProviderKind } from '@todex/protocol/v2';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import {
  MCP_TEMPLATE,
  SKILL_NAME,
  mcpCreateTarget,
  parseMcpConfig,
  skillContentValid,
  skillCreateTarget,
  skillSourceLabel,
  skillTemplate,
  type BackendCapabilities,
} from '../../session/capabilities';
import { useStore } from '../../session/store';
import { Field } from '../field';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import type { PanelBackend } from './backend-scope';
import { capabilityChoice, useBackendCapabilities } from './capabilities';
import { SelectMenu } from './select-menu';
import { useUnsavedGuard } from './unsaved-guard';

/*
 * The skill and MCP editors of a CLI page's MCP / Skill section (the
 * desktop's `screens/CapabilityEditor.tsx`), each a pushed screen. `page`
 * is the CLI page's provider or `common`; `target` and `resourceId` name the
 * entry edited, none creates one where the backend allows it.
 */

type EditorProps = { backend: PanelBackend; page: string; target?: string; resourceId?: string };

const spinner = (label: string) => <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={label} /></View>;

/** The catalogs an editor needs, read if a deep link skipped the list. */
function useEditorCatalogs(backend: PanelBackend, page: string) {
  const caps = useBackendCapabilities(backend);
  const choice = capabilityChoice(backend, page);
  const { providers } = backend.status;
  const available = useMemo(() => providers.filter((item) => item.available).map((item) => item.id), [providers]);
  const shown = useMemo(() => (choice === 'common' ? available : choice ? [choice] : []), [available, choice]);
  useEffect(() => {
    if (backend.open && caps) caps.ensure(shown);
  }, [backend.open, caps, shown]);
  return { caps, choice, available };
}

const providerIn = (available: readonly ProviderKind[], value: string | undefined) => available.find((id) => id === value);

export function SkillEditor({ backend, page, target, resourceId }: EditorProps) {
  const t = useT();
  const { caps, choice, available } = useEditorCatalogs(backend, page);
  if (!caps || !choice) return null;
  if (!caps.workspacePath) return <Notice status="warning" description={t('cap.noScratchRoot')} />;
  const provider = providerIn(available, target);
  if (resourceId) {
    if (!provider) return null;
    return <SkillEditLoader caps={caps} provider={provider} resourceId={resourceId} />;
  }
  return <SkillCreateLoader caps={caps} choice={choice} available={available} />;
}

function SkillCreateLoader({ caps, choice, available }: { caps: BackendCapabilities; choice: ProviderKind | 'common'; available: ProviderKind[] }) {
  const t = useT();
  const catalogs = useStore(caps.state, (state) => state.catalogs);
  const shown = choice === 'common' ? available : [choice];
  if (shown.some((id) => !catalogs[id] || catalogs[id].status === 'loading')) return spinner(t('cap.loading'));
  const target = skillCreateTarget(choice, catalogs, available);
  if (!target) return <Notice status="warning" description={t('cap.notWritable')} />;
  return <SkillForm caps={caps} create={target} name="" content={skillTemplate('')} />;
}

function SkillEditLoader({ caps, provider, resourceId }: { caps: BackendCapabilities; provider: ProviderKind; resourceId: string }) {
  const t = useT();
  const skill = useStore(caps.state, (state) => state.catalogs[provider]?.skills?.skills.find((item) => item.resourceId === resourceId));
  const preview = useStore(caps.state, (state) => state.previews[`${provider}\n${resourceId}`]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (preview !== undefined) return;
    caps.loadPreview(provider, resourceId).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t('cap.previewFailed')));
  }, [caps, preview, provider, resourceId, t]);
  if (!skill) return spinner(t('cap.loading'));
  // An invalid skill may not read; it opens empty, as on the desktop.
  if (preview === undefined && !error) return spinner(t('cap.loadingSkill'));
  return (
    <View className="gap-4">
      {error ? <Notice status="danger" title={t('cap.previewFailed')} description={error} /> : null}
      <SkillForm caps={caps} edit={{ provider, resourceId }} name={skill.name} content={preview ?? ''} />
    </View>
  );
}

function SkillForm({ caps, create, edit, name: initialName, content: initialContent }: {
  caps: BackendCapabilities;
  create?: { provider: ProviderKind; sources: string[] };
  edit?: { provider: ProviderKind; resourceId: string };
  name: string;
  content: string;
}) {
  const t = useT();
  const notify = useNotify();
  const [source, setSource] = useState(create?.sources[0] ?? '');
  const [name, setName] = useState(initialName);
  const [content, setContent] = useState(initialContent);
  const [saving, setSaving] = useState(false);
  const creating = Boolean(create);
  const nameInvalid = creating && name.length > 0 && !SKILL_NAME.test(name);
  const contentInvalid = !skillContentValid(content);
  const canSave = !saving && !contentInvalid && (!creating || (SKILL_NAME.test(name) && Boolean(source)));
  const dirty = content !== initialContent || name !== initialName;
  const { dialog, leave } = useUnsavedGuard(dirty && !saving);

  const save = async () => {
    setSaving(true);
    try {
      if (create) await caps.createSkill(create.provider, { source, name, content });
      else if (edit) await caps.updateSkill(edit.provider, edit.resourceId, content);
      notify({ status: 'success', title: t(creating ? 'cap.skillCreated' : 'cap.skillSaved', { name }) });
      leave();
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('cap.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className="gap-4">
      {create ? (
        <>
          <View className="flex-row items-center gap-3">
            <Text className="flex-1">{t('cap.location')}</Text>
            <SelectMenu
              label={t('cap.location')}
              value={source}
              options={create.sources.map((item) => ({ id: item, label: skillSourceLabel(item) }))}
              onChange={setSource}
            />
          </View>
          <Field label={t('cap.skillName')} error={nameInvalid ? t('cap.skillNameHint') : undefined}>
            <Input isInvalid={nameInvalid}>
              <InputField
                value={name}
                onChangeText={(next) => {
                  // Keep the front matter name in step until the body is edited.
                  if (content === skillTemplate(name)) setContent(skillTemplate(next));
                  setName(next);
                }}
                accessibilityLabel={t('cap.skillName')}
                placeholder="my-skill"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </Input>
          </Field>
        </>
      ) : null}
      <Field label="SKILL.md" error={contentInvalid ? t('cap.frontMatterHint') : undefined}>
        <Textarea isInvalid={contentInvalid} className="h-96">
          <TextareaInput
            value={content}
            onChangeText={setContent}
            accessibilityLabel="SKILL.md"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            className="font-mono text-sm"
          />
        </Textarea>
      </Field>
      <Button isDisabled={!canSave} onPress={() => { void save(); }}>
        <ButtonText>{saving ? t('settingsPage.saving') : t('common.save')}</ButtonText>
      </Button>
      {dialog}
    </View>
  );
}

export function McpEditor({ backend, page, target, resourceId }: EditorProps) {
  const t = useT();
  const { caps, choice, available } = useEditorCatalogs(backend, page);
  if (!caps || !choice) return null;
  if (!caps.workspacePath) return <Notice status="warning" description={t('cap.noScratchRoot')} />;
  const provider = providerIn(available, target);
  if (resourceId) {
    if (!provider) return null;
    return <McpEditLoader caps={caps} provider={provider} resourceId={resourceId} />;
  }
  return <McpCreateLoader caps={caps} choice={choice} />;
}

function McpCreateLoader({ caps, choice }: { caps: BackendCapabilities; choice: ProviderKind | 'common' }) {
  const t = useT();
  const catalogs = useStore(caps.state, (state) => state.catalogs);
  if (choice !== 'common' && (!catalogs[choice] || catalogs[choice].status === 'loading')) return spinner(t('cap.loading'));
  const target = mcpCreateTarget(choice, catalogs);
  if (!target) return <Notice status="warning" description={t('cap.notWritable')} />;
  return <McpForm caps={caps} create={target} name="" text={MCP_TEMPLATE} />;
}

function McpEditLoader({ caps, provider, resourceId }: { caps: BackendCapabilities; provider: ProviderKind; resourceId: string }) {
  const t = useT();
  const config = useStore(caps.state, (state) => state.configs[`${provider}\n${resourceId}`]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (config) return;
    caps.loadConfig(provider, resourceId).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t('cap.mcpConfigFailed')));
  }, [caps, config, provider, resourceId, t]);
  if (error) return <Notice status="danger" title={t('cap.mcpConfigFailed')} description={error} />;
  if (!config) return spinner(t('cap.loadingMcp'));
  return <McpForm caps={caps} edit={{ provider, resourceId, config }} name={config.descriptor.name} text={JSON.stringify(config.config, null, 2)} />;
}

function McpForm({ caps, create, edit, name: initialName, text: initialText }: {
  caps: BackendCapabilities;
  create?: { provider: ProviderKind; scopes: CatalogScope[] };
  edit?: { provider: ProviderKind; resourceId: string; config: McpServerConfig };
  name: string;
  text: string;
}) {
  const t = useT();
  const notify = useNotify();
  const [scope, setScope] = useState<CatalogScope>(create?.scopes[0] ?? 'user');
  const [name, setName] = useState(initialName);
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);
  const config = parseMcpConfig(text);
  const trimmed = name.trim();
  const canSave = !saving && config !== null && trimmed.length > 0;
  const dirty = text !== initialText || name !== initialName;
  const { dialog, leave } = useUnsavedGuard(dirty && !saving);
  const scopeLabel = (item: CatalogScope) => t(item === 'project' ? 'cap.scopeProject' : 'cap.scopeUser');

  const save = async () => {
    if (!config) return;
    setSaving(true);
    try {
      if (create) await caps.createMcpServer(create.provider, { scope, name: trimmed, config });
      else if (edit) await caps.updateMcpServer(edit.provider, edit.resourceId, { name: trimmed, config });
      notify({ status: 'success', title: t(create ? 'cap.mcpCreated' : 'cap.mcpSaved', { name: trimmed }) });
      leave();
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('cap.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className="gap-4">
      {edit ? <Text variant="body-2" className="font-mono text-text-secondary" numberOfLines={2} selectable>{edit.config.path}</Text> : null}
      {create ? (
        <View className="flex-row items-center gap-3">
          <Text className="flex-1">{t('cap.location')}</Text>
          <SelectMenu label={t('cap.location')} value={scope} options={create.scopes.map((item) => ({ id: item, label: scopeLabel(item) }))} onChange={setScope} />
        </View>
      ) : null}
      <Field label={t('cap.mcpName')}>
        <Input>
          <InputField value={name} onChangeText={setName} accessibilityLabel={t('cap.mcpName')} placeholder="my-server" autoCapitalize="none" autoCorrect={false} />
        </Input>
      </Field>
      <Field label={t('cap.mcpConfigJson')} hint={config ? t('cap.mcpConfigHint') : undefined} error={config ? undefined : t('cap.mcpConfigInvalid')}>
        <Textarea isInvalid={!config} className="h-80">
          <TextareaInput
            value={text}
            onChangeText={setText}
            accessibilityLabel={t('cap.mcpConfigJson')}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            className="font-mono text-sm"
          />
        </Textarea>
      </Field>
      <Button isDisabled={!canSave} onPress={() => { void save(); }}>
        <ButtonText>{saving ? t('settingsPage.saving') : t('common.save')}</ButtonText>
      </Button>
      {dialog}
    </View>
  );
}
