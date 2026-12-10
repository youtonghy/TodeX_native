import { parseCustomAgentMention } from '@todex/protocol/referenceMenu';
import { providerDisplayName } from '@todex/protocol/v2';
import { effortLabel } from './models';

export type ComposerTokenType = 'attachment' | 'reference' | 'command' | 'capability';
export type AttachmentDraftKind = 'reference' | 'file' | 'text' | 'image';

export type ComposerTokenData = {
  attachmentKind?: AttachmentDraftKind;
  attachmentName?: string;
  referenceType?: string;
  tone?: 'neutral' | 'accent';
};

export type ComposerToken = {
  type: ComposerTokenType;
  value: string;
  label: string;
  data: ComposerTokenData;
};

export type ComposerSegment = string | ComposerToken;

export const COMPOSER_TOKEN_SOURCE = '\\[(引用|文件|文本|图片):([^\\]\n]+)\\]';

const TOKEN_KIND_BY_LABEL: Record<string, AttachmentDraftKind> = {
  引用: 'reference',
  文件: 'file',
  文本: 'text',
  图片: 'image',
};

const ATTACHMENT_ANCHORED = new RegExp(`^${COMPOSER_TOKEN_SOURCE}`);
// Leading slash commands (plus Pi's two-word `/todex <command>`).
const COMMAND_ANCHORED = /^\/todex [^\s/]+(?=\s|$)|^\/[^\s/]+(?=\s|$)/;
// `@` mentions (quoted typed references or unspaced paths/names).
const REFERENCE_ANCHORED = /^@(?:[a-z]+:"[^"\n]*"|[^\s@]+)/;
// `#name` MCP servers; bare numeric `#123` stays plain text.
const CAPABILITY_ANCHORED = /^#(?!\d+(?:\s|$))[^\s#@]+/;

const TRIGGER_CHARS = /[\[/@#]/g;
const REFERENCE_BOUNDARY = /[\s(\[{"']/;

const unquote = (text: string) => text.replace(/^"(.*)"$/, '$1');

export function composerTokenKindFromLabel(label: string): AttachmentDraftKind | undefined {
  return TOKEN_KIND_BY_LABEL[label];
}

/** The chip for a capsule token's text, or null when it isn't one. */
export function attachmentChip(text: string): ComposerToken | null {
  const match = ATTACHMENT_ANCHORED.exec(text);
  const kind = match ? composerTokenKindFromLabel(match[1]) : undefined;
  if (!match || !kind || match[0].length !== text.length) return null;
  const data: ComposerTokenData = { attachmentKind: kind, attachmentName: match[2], tone: kind === 'reference' ? 'accent' : 'neutral' };
  return { type: 'attachment', value: text, label: match[2], data };
}

/**
 * `Codex · GPT-6 Astra · high` for a custom agent mention, null for other text
 * (ported from desktop's `composerTokens.ts`).
 */
export function customAgentLabel(text: string, modelName?: (agent: string, model: string) => string): string | null {
  const custom = parseCustomAgentMention(text);
  if (!custom) return null;
  return [
    providerDisplayName(custom.agent),
    custom.model ? modelName?.(custom.agent, custom.model) ?? custom.model : null,
    custom.reasoningEffort ? effortLabel(custom.reasoningEffort) : null,
  ].filter(Boolean).join(' · ');
}

/** The chip an `@` pick becomes, from the text it inserts (`@src/a.ts`, `@ssh:host`). */
export function referenceChip(text: string): ComposerToken {
  const value = text.trim();
  const body = value.replace(/^@/, '');
  const typed = /^([a-z]+):(.+)$/.exec(body);
  let referenceType: string;
  let label: string;
  if (typed) {
    referenceType = typed[1];
    label = customAgentLabel(value) ?? unquote(typed[2]);
  } else {
    referenceType = body.endsWith('/') ? 'folder' : 'file';
    label = body;
  }
  if (referenceType === 'file' || referenceType === 'folder') {
    const trimmed = label.replace(/\/+$/, '');
    const name = trimmed.slice(trimmed.lastIndexOf('/') + 1) || trimmed;
    label = label.endsWith('/') ? `${name}/` : name;
  }
  const data: ComposerTokenData = { referenceType, tone: 'neutral' };
  return { type: 'reference', value, label: label || value, data };
}

/** The chip a slash command becomes. */
export function commandChip(command: string): ComposerToken {
  const value = command.trim();
  return { type: 'command', value, label: value, data: { tone: 'accent' } };
}

/** The chip a `#` MCP server becomes. */
export function capabilityChip(text: string): ComposerToken {
  const value = text.trim();
  return { type: 'capability', value, label: value, data: { tone: 'neutral' } };
}

/**
 * Splits prompt text into plain string segments and inline token chips using an
 * explicit character scanner (avoids ES2018 regex lookbehind for Hermes safety).
 */
export function parseComposerText(text: string): ComposerSegment[] {
  const segments: ComposerSegment[] = [];
  let last = 0;
  TRIGGER_CHARS.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TRIGGER_CHARS.exec(text)) !== null) {
    const idx = match.index;
    const ch = match[0];
    let matched: string | null = null;
    let chip: ComposerToken | null = null;

    if (ch === '[') {
      const candidate = ATTACHMENT_ANCHORED.exec(text.slice(idx));
      if (candidate) {
        const parsed = attachmentChip(candidate[0]);
        if (parsed) {
          matched = candidate[0];
          chip = parsed;
        }
      }
    } else if (ch === '/' && idx === 0) {
      const candidate = COMMAND_ANCHORED.exec(text);
      if (candidate) {
        matched = candidate[0];
        chip = commandChip(matched);
      }
    } else if (ch === '@' && (idx === 0 || REFERENCE_BOUNDARY.test(text[idx - 1]))) {
      const candidate = REFERENCE_ANCHORED.exec(text.slice(idx));
      if (candidate) {
        matched = candidate[0];
        chip = referenceChip(matched);
      }
    } else if (ch === '#' && (idx === 0 || /\s/.test(text[idx - 1]))) {
      const candidate = CAPABILITY_HASH_RE.exec(text.slice(idx));
      if (candidate) {
        matched = candidate[0];
        chip = capabilityChip(matched);
      }
    }

    if (matched && chip) {
      if (idx > last) segments.push(text.slice(last, idx));
      segments.push(chip);
      last = idx + matched.length;
      TRIGGER_CHARS.lastIndex = last;
    }
  }
  if (last < text.length) segments.push(text.slice(last));
  return segments;
}

const CAPABILITY_HASH_RE = CAPABILITY_ANCHORED;
