import { applyConversationRuntimeEvents, createConversationRuntime, type ConversationRuntime } from '@todex/protocol/conversationRuntime';
import type { ConversationEvent } from '@todex/protocol/v2';
import { t } from '../i18n';
import { canApplyPluginDraft, editorRequestCurrent, PiExtensionEffects, piExtensionPlainText, piPanelView, piRuntimeStopReason } from './piExtension';

const event = (sequence: number, type: string, payload: Record<string, unknown>): ConversationEvent => ({
  schemaVersion: 2, eventId: `e${sequence}`, conversationId: 'c1', sequence, time: '2026-10-01T00:00:00Z', type, payload,
});
const ui = (sequence: number, payload: Record<string, unknown>) => event(sequence, 'extension.ui', { runtimeId: 'r1', ...payload });
const ready = event(1, 'provider.runtime', { provider: 'pi', runtimeId: 'r1', status: 'ready' });

function project(events: ConversationEvent[]): ConversationRuntime {
  return applyConversationRuntimeEvents(createConversationRuntime('c1', 'w'), events).state;
}

test('plain text drops terminal colours, hyperlinks and control characters but keeps lines', () => {
  expect(piExtensionPlainText('\u001b[1;32mok\u001b[0m \u001b]8;;https://x\u0007link\u001b]8;;\u0007\r\nnext\u0007')).toBe('ok link\nnext');
});

test('known stop reasons are translated; others show as plain text', () => {
  expect(piRuntimeStopReason('user_closed')).toBe(t('pi.reasonUserClosed'));
  expect(piRuntimeStopReason('\u001b[31mcustom\u001b[0m')).toBe('custom');
});

test('only an empty composer takes an extension draft by itself', () => {
  expect(canApplyPluginDraft('')).toBe(true);
  expect(canApplyPluginDraft(' ')).toBe(false);
});

test('effects run once, for live events only', () => {
  const effects = new PiExtensionEffects();
  const notice = ui(2, { method: 'notify', message: 'hi', notifyType: 'error' });
  const editor = ui(3, { method: 'setEditorText', text: 'draft' });
  const state = project([ready, notice, editor]);
  // Not marked live: a replay.
  expect(effects.consume(notice, state)).toBeUndefined();
  effects.markLive(notice);
  effects.markLive(editor);
  effects.markLive(ready); // not an extension.ui event: never an effect
  expect(effects.consume(notice, state)).toMatchObject({ kind: 'notice', notice: { level: 'error', message: 'hi' } });
  expect(effects.consume(editor, state)).toMatchObject({ kind: 'editor', request: { eventId: 'e3', text: 'draft' } });
  expect(effects.consume(ready, state)).toBeUndefined();
  // Consumed: marking again (a reconnect's backfill) does not repeat it.
  effects.markLive(notice);
  expect(effects.consume(notice, state)).toBeUndefined();
});

test('a stopped run has no effects and withdraws its editor request', () => {
  const effects = new PiExtensionEffects();
  const editor = ui(2, { method: 'setEditorText', text: 'draft' });
  const live = project([ready, editor]);
  const request = live.extensionUi.editorRequest;
  if (!request) throw new Error('no request');
  expect(editorRequestCurrent(request, live)).toBe(true);
  const stopped = applyConversationRuntimeEvents(live, [event(3, 'provider.runtime', { provider: 'pi', runtimeId: 'r1', status: 'stopped' })]).state;
  expect(editorRequestCurrent(request, stopped)).toBe(false);
  expect(editorRequestCurrent(request, null)).toBe(false);
  effects.markLive(editor);
  expect(effects.consume(editor, stopped)).toBeUndefined();
});

test('the panel above shows statuses, its widgets, notices and the run; below only widgets placed there', () => {
  const state = project([
    ready,
    ui(2, { method: 'setStatus', statusKey: 'git', statusText: 'clean' }),
    ui(3, { method: 'setWidget', widgetKey: 'todo', widgetLines: ['a', 'b'] }),
    ui(4, { method: 'setWidget', widgetKey: 'foot', widgetLines: ['c'], widgetPlacement: 'belowEditor' }),
    ui(5, { method: 'notify', message: 'done' }),
    ui(6, { method: 'setTitle', title: '\u001b[1mTasks\u001b[0m' }),
  ]);
  const above = piPanelView(state.extensionUi, 'aboveEditor', state.providerRuntime, false);
  expect(above).toMatchObject({ title: 'Tasks', running: true, stopped: false, empty: false, stopReason: '' });
  expect(above?.statuses.map((item) => item.key)).toEqual(['git']);
  expect(above?.widgets.map((item) => item.key)).toEqual(['todo']);
  expect(above?.notices).toHaveLength(1);
  const below = piPanelView(state.extensionUi, 'belowEditor', state.providerRuntime, true);
  expect(below).toMatchObject({ title: t('pi.subtitle'), running: false, statuses: [], notices: [] });
  expect(below?.widgets.map((item) => item.key)).toEqual(['foot']);
});

test('a stopped run keeps its panel with the reason; a panel with nothing to show is hidden', () => {
  const stopped = project([ready, event(2, 'provider.runtime', { provider: 'pi', runtimeId: 'r1', status: 'stopped', reason: 'daemon_shutdown' })]);
  expect(piPanelView(stopped.extensionUi, 'aboveEditor', stopped.providerRuntime, false)).toMatchObject({
    title: t('pi.defaultTitle'), stopped: true, empty: true, stopReason: t('pi.reasonDaemonShutdown'),
  });
  expect(piPanelView(stopped.extensionUi, 'belowEditor', stopped.providerRuntime, false)).toBeNull();
  const idle = createConversationRuntime('c1', 'w');
  expect(piPanelView(idle.extensionUi, 'aboveEditor', undefined, false)).toBeNull();
  // A pending draft suggestion alone shows the panel above.
  expect(piPanelView(idle.extensionUi, 'aboveEditor', undefined, true)).not.toBeNull();
});
