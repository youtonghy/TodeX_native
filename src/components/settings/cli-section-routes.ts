import type { Href } from 'expo-router';
import type { ComponentProps } from 'react';
import type { useT } from '../../i18n';
import type { CliSectionId } from '../../session/cliSections';
import type { Icon } from '../icon';

/** How a CLI page's section opens: its row's icon and title, and the screen it pushes. */
export type CliSectionRoute = {
  icon: ComponentProps<typeof Icon>['name'];
  title: (t: ReturnType<typeof useT>, provider: string) => string;
  href: (provider: string, name: string) => Href;
};

/**
 * The sections that have a screen. A section `cliSections` lists without an
 * entry here is not shown. One entry per section; keep them in the order of
 * `CliSectionId`.
 */
export const CLI_SECTION_ROUTES: Partial<Record<CliSectionId, CliSectionRoute>> = {
  form: {
    icon: 'options-outline',
    title: (t) => t('cliSettings.tabForm'),
    href: (provider, name) => ({ pathname: '/settings/cli/[provider]/form', params: { provider, name } }),
  },
  env: {
    icon: 'list-outline',
    title: (t) => t('cliSettings.tabEnv'),
    href: (provider, name) => ({ pathname: '/settings/cli/[provider]/env', params: { provider, name } }),
  },
  plugins: {
    icon: 'extension-puzzle-outline',
    title: (t) => t('cliSettings.tabPlugins'),
    href: (provider, name) => ({ pathname: '/settings/cli/[provider]/plugins', params: { provider, name } }),
  },
  mcp: {
    icon: 'server-outline',
    // The desktop labels the tab MCP in every language.
    title: () => 'MCP',
    href: (provider, name) => ({ pathname: '/settings/cli/[provider]/mcp', params: { provider, name } }),
  },
  capabilities: {
    icon: 'sparkles-outline',
    title: (t) => t('cliPage.tabCapabilities'),
    href: (provider, name) => ({ pathname: '/settings/cli/[provider]/capabilities', params: { provider, name } }),
  },
  accounts: {
    icon: 'key-outline',
    title: (t) => t('cliPage.tabAccounts'),
    href: (provider) => ({ pathname: '/settings/accounts/[agent]', params: { agent: provider } }),
  },
  cleanup: {
    icon: 'trash-bin-outline',
    title: (t) => t('cliPage.tabCleanup'),
    href: (provider, name) => ({ pathname: '/settings/cli/[provider]/cleanup', params: { provider, name } }),
  },
  instructions: {
    icon: 'document-text-outline',
    // The desktop labels the tab AGENTS.md for every CLI; the file Claude Code reads is CLAUDE.md.
    title: (_t, provider) => (provider === 'claude-code' ? 'CLAUDE.md' : 'AGENTS.md'),
    href: (provider, name) => ({ pathname: '/settings/cli/[provider]/instructions', params: { provider, name } }),
  },
  raw: {
    icon: 'code-slash-outline',
    title: (t) => t('cliSettings.tabRaw'),
    href: (provider, name) => ({ pathname: '/settings/cli/[provider]/raw', params: { provider, name } }),
  },
};
