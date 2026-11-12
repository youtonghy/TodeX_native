import { AGENT_BROWSER_UNWATCH_ID_PREFIX, AGENT_BROWSER_WATCH_ID_PREFIX } from '@todex/protocol/agentDesktop';
import type { LinkEvents } from './link';
import { createStore, type Store } from './store';

/** The latest frame of a conversation's agent browser tab, ready for an image view. */
export type AgentBrowserFrameView = { seq: number; uri: string; width: number; height: number };

/** What a watched conversation's live view shows: a frame, nothing yet, or no tab (`closed`). */
export type AgentBrowserView = { frame: AgentBrowserFrameView | null; closed: boolean };

export type AgentBrowserDeps = {
  /** Sends a frame on the backend's socket; false when its link is not open. */
  send: (backendId: string, type: string, payload: Record<string, unknown>, idPrefix: string) => boolean;
  listen: (events: LinkEvents) => () => void;
};

const EMPTY: AgentBrowserView = { frame: null, closed: false };

const viewKey = (backendId: string, conversationId: string) => `${backendId}\n${conversationId}`;

/**
 * Live views of the agents' browser tabs (`agentBrowser.watch` on the
 * socket, answered by `agentBrowser.frame` messages). Several views of one
 * conversation share one watch; watches are per socket, so a reopened link
 * watches again what is still on screen. Ported from the desktop's
 * `watchAgentBrowser` in `useTodeXSession`.
 */
export class AgentBrowserWatches {
  readonly views: Store<Record<string, AgentBrowserView>> = createStore<Record<string, AgentBrowserView>>({});
  private readonly watchers = new Map<string, number>();

  constructor(private readonly deps: AgentBrowserDeps) {}

  /** Starts listening to the backends' messages; returns a stop function. */
  attach(): () => void {
    return this.deps.listen({
      onOpen: (link) => {
        for (const key of this.watchers.keys()) {
          const [backendId, conversationId] = key.split('\n');
          if (backendId === link.id) this.sendWatch(backendId, conversationId, true);
        }
      },
      onMessage: (link, message) => {
        if (message.type !== 'agentBrowser.frame') return;
        this.receive(link.id, message.payload ?? {});
      },
    });
  }

  view(backendId: string, conversationId: string): AgentBrowserView {
    return this.views.get()[viewKey(backendId, conversationId)] ?? EMPTY;
  }

  /** Streams the conversation's browser tab while the returned function is not called. */
  watch(backendId: string, conversationId: string): () => void {
    const key = viewKey(backendId, conversationId);
    const count = this.watchers.get(key) ?? 0;
    this.watchers.set(key, count + 1);
    if (!count) this.sendWatch(backendId, conversationId, true);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = (this.watchers.get(key) ?? 1) - 1;
      if (left > 0) {
        this.watchers.set(key, left);
        return;
      }
      this.watchers.delete(key);
      this.sendWatch(backendId, conversationId, false);
      // The next view starts clean rather than showing a stale page.
      this.views.set((all) => {
        if (!(key in all)) return all;
        const next = { ...all };
        delete next[key];
        return next;
      });
    };
  }

  private sendWatch(backendId: string, conversationId: string, watch: boolean): void {
    this.deps.send(
      backendId,
      watch ? 'agentBrowser.watch' : 'agentBrowser.unwatch',
      { conversationId },
      watch ? AGENT_BROWSER_WATCH_ID_PREFIX : AGENT_BROWSER_UNWATCH_ID_PREFIX,
    );
  }

  private receive(backendId: string, payload: Record<string, unknown>): void {
    const conversationId = typeof payload.conversationId === 'string' ? payload.conversationId : '';
    const key = viewKey(backendId, conversationId);
    if (!conversationId || !this.watchers.has(key)) return;
    if (payload.closed === true) {
      this.views.set((all) => ({ ...all, [key]: { frame: null, closed: true } }));
      return;
    }
    const { seq, data, mimeType, width, height } = payload;
    if (typeof seq !== 'number' || typeof data !== 'string' || !data) return;
    const current = this.views.get()[key]?.frame;
    // The backend replaces unsent frames, but a reconnect can replay an older one.
    if (current && seq <= current.seq) return;
    const frame: AgentBrowserFrameView = {
      seq,
      uri: `data:${typeof mimeType === 'string' ? mimeType : 'image/jpeg'};base64,${data}`,
      width: typeof width === 'number' ? width : 0,
      height: typeof height === 'number' ? height : 0,
    };
    this.views.set((all) => ({ ...all, [key]: { frame, closed: false } }));
  }
}
