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

/** The plain-text fallback terminal keeps this much of the latest output. */
export const PLAIN_TERMINAL_LIMIT = 64 * 1024;

/**
 * Terminal output as plain text, for builds without the xterm WebView:
 * escape sequences dropped, backspace and a lone carriage return (which
 * redraws the line, as prompts and progress bars do) applied, other control
 * characters removed. Keeps the last `limit` characters.
 */
export function appendPlainTerminal(current: string, data: string, limit = PLAIN_TERMINAL_LIMIT): string {
  const clean = data.slice(-limit * 2).replace(ANSI, '').replace(/\r\n/g, '\n');
  let text = current;
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (char === '\n' || char === '\t') {
      text += char;
    } else if (char === '\r') {
      // A carriage return at the end of a chunk is usually half of a split \r\n.
      if (index < clean.length - 1) text = text.slice(0, text.lastIndexOf('\n') + 1);
    } else if (char === '\b') {
      if (text && !text.endsWith('\n')) text = text.slice(0, -1);
    } else if (char >= ' ' && char !== '\x7f') {
      text += char;
    }
  }
  return text.length > limit ? text.slice(-limit) : text;
}
