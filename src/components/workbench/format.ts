import { maskSshExecOutput, type SshExecRun } from '@todex/protocol/ssh';
import type { SubagentRun } from '@todex/protocol/v2';
import type { MessageKey } from '../../i18n';

// Formatting for the workbench panes, kept free of UI imports so Jest can run it.

/** With Ctrl held, a letter (or one of `@[\]^_`) becomes its control character. */
export function withControl(data: string): string {
  if (data.length !== 1) return data;
  const code = data.toUpperCase().charCodeAt(0);
  return code >= 64 && code <= 95 ? String.fromCharCode(code & 31) : data;
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** Usage values above zero (zero means "not reported"), labelled like the desktop's usage chips. */
export function usageStats(usage: SubagentRun['usage'], t: (key: MessageKey) => string): { key: string; label: string; text: string }[] {
  return Object.entries(usage ?? {})
    .filter(([, value]) => typeof value === 'number' && value > 0)
    .map(([key, value]) => {
      const k = key.toLowerCase();
      if (/tool/.test(k)) return { key, label: t('aside.subagentUsageTools'), text: value.toLocaleString() };
      if (/duration|elapsed|_ms$/.test(k)) return { key, label: t('aside.subagentDuration'), text: formatMs(value) };
      if (/^(input|prompt)(_tokens?)?$/.test(k)) return { key, label: t('aside.subagentUsageInput'), text: value.toLocaleString() };
      if (/^(output|completion)(_tokens?)?$/.test(k)) return { key, label: t('aside.subagentUsageOutput'), text: value.toLocaleString() };
      if (/^(total_)?tokens?$/.test(k)) return { key, label: t('aside.subagentUsageTokens'), text: value.toLocaleString() };
      return { key, label: key, text: value.toLocaleString() };
    });
}

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

/** The recorded output with the values hidden from the agent masked (the desktop covers them until revealed). */
export function maskedSshOutput(run: Pick<SshExecRun, 'output' | 'redactedValues'>): string {
  const chunks = run.output.map((chunk) => ({ stream: chunk.stream, data: chunk.data.replace(ANSI, '') }));
  return maskSshExecOutput(chunks, run.redactedValues)
    .map((segments) => segments.map((segment) => (segment.redacted ? '••••••' : segment.text)).join(''))
    .join('');
}
