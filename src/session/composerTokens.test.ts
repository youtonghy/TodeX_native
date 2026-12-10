import { formatCustomAgentMention } from '@todex/protocol/referenceMenu';
import { customAgentLabel, parseComposerText } from './composerTokens';

test('parseComposerText splits commands, attachments, @references and #capabilities cleanly without lookbehind', () => {
  const customMention = formatCustomAgentMention({ agent: 'codex', model: 'gpt-5', reasoningEffort: 'extra-high' });
  const input = `/review check [文件:notes.md] and @src/app/index.ts (@ssh:prod) #github issue #123 and foo@bar.com with ${customMention}`;
  const segments = parseComposerText(input);

  expect(segments).toEqual([
    { type: 'command', value: '/review', label: '/review', data: { tone: 'accent' } },
    ' check ',
    { type: 'attachment', value: '[文件:notes.md]', label: 'notes.md', data: { attachmentKind: 'file', attachmentName: 'notes.md', tone: 'neutral' } },
    ' and ',
    { type: 'reference', value: '@src/app/index.ts', label: 'index.ts', data: { referenceType: 'file', tone: 'neutral' } },
    ' (',
    { type: 'reference', value: '@ssh:prod)', label: 'prod)', data: { referenceType: 'ssh', tone: 'neutral' } },
    ' ',
    { type: 'capability', value: '#github', label: '#github', data: { tone: 'neutral' } },
    ' issue #123 and foo@bar.com with ',
    { type: 'reference', value: customMention, label: 'Codex CLI · gpt-5 · xhigh', data: { referenceType: 'agent', tone: 'neutral' } },
  ]);
});

test('parseComposerText handles Pi /todex commands, folders, consecutive tokens and quoted references', () => {
  const segments = parseComposerText('/todex compact @folder:src/session/ @skill:"my skill" [引用:Quote]');
  expect(segments).toEqual([
    { type: 'command', value: '/todex compact', label: '/todex compact', data: { tone: 'accent' } },
    ' ',
    { type: 'reference', value: '@folder:src/session/', label: 'session/', data: { referenceType: 'folder', tone: 'neutral' } },
    ' ',
    { type: 'reference', value: '@skill:"my skill"', label: 'my skill', data: { referenceType: 'skill', tone: 'neutral' } },
    ' ',
    { type: 'attachment', value: '[引用:Quote]', label: 'Quote', data: { attachmentKind: 'reference', attachmentName: 'Quote', tone: 'accent' } },
  ]);
});

test('customAgentLabel formats agent with optional model display name', () => {
  const mention = formatCustomAgentMention({ agent: 'claude-code', model: 'claude-opus-4-6', reasoningEffort: 'high' });
  expect(customAgentLabel(mention, (_agent, model) => (model === 'claude-opus-4-6' ? 'Opus 4.6' : model)))
    .toBe('Claude Code · Opus 4.6 · high');
  expect(customAgentLabel('@src/file.ts')).toBeNull();
});
