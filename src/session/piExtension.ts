import { canonicalConversationEventType, type ConversationEvent, type ProviderRuntimeState } from '@todex/protocol/v2';
import type {
  ConversationRuntime, ExtensionEditorRequest, ExtensionNotice, ExtensionStatus, ExtensionUiState, ExtensionWidget,
} from '@todex/protocol/conversationRuntime';
import { t, type MessageKey } from '../i18n';

/**
 * What Pi extensions show beside the composer (the desktop's
 * `components/piExtensionPresentation.ts`, `session/piExtensionEffects.ts` and
 * the rules of `components/PiExtensionPanel.tsx`): plain text for terminal
 * output, stop reasons, the one-shot effects of live `extension.ui` events,
 * and what each panel shows.
 */

/** Terminal decoration is presentation only; keep the original event and editor text intact. */
export function piExtensionPlainText(value: string): string {
  return value
    // OSC (including hyperlinks and title changes) and other terminal string commands.
    .replace(/(?:\u001b\]|\u009d)[\s\S]*?(?:\u0007|\u001b\\|\u009c|$)/g, '')
    .replace(/(?:\u001b[P^_]|[\u0090\u009e\u009f])[\s\S]*?(?:\u001b\\|\u009c|$)/g, '')
    .replace(/(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b[ -/]*[@-~]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '');
}

const RUNTIME_STOP_REASONS: Record<string, MessageKey> = {
  user_closed: 'pi.reasonUserClosed',
  maintenance_compact: 'pi.reasonMaintenanceCompact',
  maintenance_clone: 'pi.reasonMaintenanceClone',
  daemon_shutdown: 'pi.reasonDaemonShutdown',
  daemon_restarted: 'pi.reasonDaemonRestarted',
  workspace_access_revoked: 'pi.reasonWorkspaceAccessRevoked',
  conversation_deleted: 'pi.reasonConversationDeleted',
  conversation_expired: 'pi.reasonConversationExpired',
  expired: 'pi.reasonExpired',
  session_closed: 'pi.reasonSessionClosed',
  native_session_closed: 'pi.reasonNativeSessionClosed',
  protocol_error: 'pi.reasonProtocolError',
};

/** Why the background run stopped: a known reason translated, else the backend's text as plain text. */
export function piRuntimeStopReason(reason: string): string {
  const key = RUNTIME_STOP_REASONS[reason];
  return key ? t(key) : piExtensionPlainText(reason);
}

export const PI_NOTICE_LABELS = { info: 'pi.noticeInfo', warning: 'pi.noticeWarning', error: 'pi.noticeError' } as const satisfies Record<ExtensionNotice['level'], MessageKey>;

/** An editor request fills the composer by itself only while it is empty (the desktop's `canApplyPluginDraft`). */
export const canApplyPluginDraft = (draft: string) => draft.length === 0;

/**
 * Whether an editor request offered earlier is still the runtime's current
 * one (the desktop's check in `runtimeUpdateRef` and `handlePluginDraft`): a
 * newer request, another runtime or a stopped run withdraws it.
 */
export function editorRequestCurrent(request: ExtensionEditorRequest, runtime: ConversationRuntime | null): boolean {
  if (!runtime) return false;
  const ui = runtime.extensionUi;
  return request.runtimeId === ui.runtimeId && request.eventId === ui.editorRequest?.eventId && runtime.providerRuntime?.status !== 'stopped';
}

const LIVE_LIMIT = 4096;
const CONSUMED_LIMIT = 8192;

function trim(set: Set<string>, limit: number): void {
  for (const oldest of set) {
    if (set.size <= limit) return;
    set.delete(oldest);
  }
}

export type PiExtensionEffect = { kind: 'notice'; notice: ExtensionNotice } | { kind: 'editor'; request: ExtensionEditorRequest };

/**
 * Journal replay only rebuilds state; one-shot effects (a notice toast, an
 * editor fill) need explicit live delivery (the desktop's `PiExtensionEffects`;
 * TodeX_backend `docs/API.md`: only `delivery: "live"` events toast or fill
 * the editor). An event is marked when it arrives live and consumed once,
 * when the runtime applied it.
 */
export class PiExtensionEffects {
  private readonly live = new Set<string>();
  private readonly consumed = new Set<string>();

  private key(event: ConversationEvent): string {
    return `${event.conversationId}:${event.eventId}`;
  }

  markLive(event: ConversationEvent): void {
    if (canonicalConversationEventType(event) !== 'extension.ui') return;
    const key = this.key(event);
    if (!this.consumed.has(key)) this.live.add(key);
    trim(this.live, LIVE_LIMIT);
  }

  /** The effect of an applied event, once; `state` is the runtime after it. */
  consume(event: ConversationEvent, state: ConversationRuntime): PiExtensionEffect | undefined {
    const key = this.key(event);
    if (!this.live.delete(key) || this.consumed.has(key)) return undefined;
    this.consumed.add(key);
    trim(this.consumed, CONSUMED_LIMIT);
    const ui = state.extensionUi;
    if (!ui.runtimeId || state.providerRuntime?.status === 'stopped') return undefined;
    const request = ui.editorRequest;
    if (request?.eventId === event.eventId && request.runtimeId === ui.runtimeId) return { kind: 'editor', request };
    const notice = ui.notices.find((item) => item.eventId === event.eventId && item.runtimeId === ui.runtimeId);
    return notice ? { kind: 'notice', notice } : undefined;
  }

  reset(): void {
    this.live.clear();
    this.consumed.clear();
  }
}

export type PiPanelPlacement = ExtensionWidget['placement'];

/** What one panel shows; null when it has nothing to show (the desktop's early return). */
export type PiPanelView = {
  title: string;
  widgets: ExtensionWidget[];
  statuses: ExtensionStatus[];
  notices: ExtensionNotice[];
  /** The background run is up (`ready`): it can be stopped. */
  running: boolean;
  stopped: boolean;
  /** Nothing but the header: says it waits for messages, or that history was kept. */
  empty: boolean;
  /** Why the run stopped, translated. */
  stopReason: string;
};

/**
 * The panel's content above or below the composer (the desktop's
 * `PiExtensionPanel`): widgets go where the extension placed them; statuses,
 * notices, the run state and the title only above.
 */
export function piPanelView(
  extensionUi: ExtensionUiState,
  placement: PiPanelPlacement,
  providerRuntime: ProviderRuntimeState | undefined,
  hasEditorRequest: boolean,
): PiPanelView | null {
  const above = placement === 'aboveEditor';
  const widgets = Object.values(extensionUi.widgets).filter((widget) => widget.placement === placement);
  const statuses = above ? Object.values(extensionUi.statuses) : [];
  const notices = above ? extensionUi.notices : [];
  const running = above && providerRuntime?.status === 'ready';
  const stopped = above && providerRuntime?.status === 'stopped';
  const count = widgets.length + statuses.length + notices.length;
  if (!count && !(above && hasEditorRequest) && !running && !stopped && !(above && extensionUi.title)) return null;
  return {
    title: above ? piExtensionPlainText(extensionUi.title || t('pi.defaultTitle')) : t('pi.subtitle'),
    widgets,
    statuses,
    notices,
    running,
    stopped,
    empty: count === 0,
    stopReason: stopped && providerRuntime?.reason ? piRuntimeStopReason(providerRuntime.reason) : '',
  };
}
