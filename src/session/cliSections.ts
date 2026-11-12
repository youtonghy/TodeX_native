import { MANAGED_PROVIDER_AGENTS } from '@todex/protocol/v2';
import { CLI_SETTINGS, hasCliSettings } from './cliSettings';

/**
 * The sections of a CLI's page, in the desktop's tab order: its
 * `CliSettingsEditor` tabs for CLIs with a settings file (Common, Environment,
 * Plugins, MCP, then the page tabs, then AGENTS.md and Raw), and the
 * `CliPageTabs` of the others. Each section is its own screen on the phone.
 */
export type CliSectionId = 'form' | 'env' | 'plugins' | 'mcp' | 'capabilities' | 'accounts' | 'cleanup' | 'instructions' | 'raw';

/** CLIs whose native session history TodeX can clean (the desktop's `NATIVE_HISTORY`). */
export const NATIVE_HISTORY_CLIS: readonly string[] = ['claude-code', 'pi', 'codex', 'grok-build', 'devin', 'omp'];

/** Ported from the desktop's `cliPageTabs` and `CliSettingsEditor` tab row. `available`: the backend offers this agent. */
export function cliSections(provider: string, available: boolean): CliSectionId[] {
  const sections: CliSectionId[] = [];
  const settings = hasCliSettings(provider) ? CLI_SETTINGS[provider] : undefined;
  if (settings?.groups.length) sections.push('form');
  if (settings?.envPath) sections.push('env');
  if (provider === 'pi' || provider === 'deepseek-harness' || provider === 'omp') sections.push('plugins');
  if (provider === 'pi') sections.push('mcp');
  if (available) sections.push('capabilities');
  if ((MANAGED_PROVIDER_AGENTS as readonly string[]).includes(provider)) sections.push('accounts');
  if (NATIVE_HISTORY_CLIS.includes(provider)) sections.push('cleanup');
  if (settings) sections.push('instructions', 'raw');
  return sections;
}
