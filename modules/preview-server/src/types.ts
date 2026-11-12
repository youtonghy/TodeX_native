/**
 * A request the loopback server read completely (head and body). The server
 * answers it only through `respondHead` / `write` / `end` / `abort`; a
 * connection serves one request at a time (keep-alive, no pipelining).
 */
export type PreviewServerRequestEvent = {
  serverId: string;
  requestId: string;
  method: string;
  /** The request-target as sent (`/src/main.tsx?t=1`, or an absolute URL). */
  target: string;
  /** Header pairs in arrival order, names as sent. */
  headers: [string, string][];
  /** Bytes waiting for `takeBody` (0: none; chunked bodies are already joined). */
  bodyLength: number;
};

/** The client closed the connection (or it failed) before `end`/`abort` for this request. */
export type PreviewServerClosedEvent = { serverId: string; requestId: string };

export type PreviewServerStarted = { port: number; ipv6: boolean };

export type PreviewServerEvents = {
  onRequest: (event: PreviewServerRequestEvent) => void;
  onClose: (event: PreviewServerClosedEvent) => void;
};

/**
 * The local Expo module `PreviewServer`: a minimal HTTP/1.1 server bound to
 * the loopback interface only (127.0.0.1, and ::1 where the device has it).
 */
export interface PreviewServerNative {
  /**
   * Listens on `port` (0: any free port) on 127.0.0.1 and ::1. Rejects with
   * code `ERR_PORT_IN_USE` when that port is taken on either address.
   */
  start(serverId: string, port: number): Promise<PreviewServerStarted>;
  /** Stops listening and closes every connection of the server. */
  stop(serverId: string): Promise<void>;
  /** The request body (once; empty afterwards). */
  takeBody(requestId: string): Promise<Uint8Array>;
  /**
   * Sends the status line and headers. Without a `content-length` header the
   * body goes out chunked; `HEAD` answers and 1xx/204/304 statuses have none.
   */
  respondHead(requestId: string, status: number, headers: [string, string][]): Promise<void>;
  /** Resolves once the socket took the bytes (backpressure). */
  write(requestId: string, chunk: Uint8Array): Promise<void>;
  /** Finishes the response; the connection reads its next request. */
  end(requestId: string): Promise<void>;
  /** Drops the connection without finishing the response. */
  abort(requestId: string): Promise<void>;
  addListener<EventName extends keyof PreviewServerEvents>(eventName: EventName, listener: PreviewServerEvents[EventName]): { remove: () => void };
}
