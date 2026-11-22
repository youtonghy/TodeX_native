import { requireOptionalNativeModule } from 'expo';

export interface PlainTunnelNative {
  /**
   * The 127.0.0.1 port that forwards to `host:port` (opened on first use,
   * opened again when iOS took the listener down). Rejects when no
   * listener can be bound.
   */
  open(host: string, port: number): Promise<number>;
  /** Stops every listener and the connections they carry. */
  closeAll(): Promise<void>;
}

/** iOS only; null on Android and web, and in a build made before this module was added. */
export const PlainTunnel: PlainTunnelNative | null = requireOptionalNativeModule<PlainTunnelNative>('PlainTunnel');
