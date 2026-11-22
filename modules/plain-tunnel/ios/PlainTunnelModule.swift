import ExpoModulesCore

private let tunnelQueue = DispatchQueue(label: "expo.modules.plaintunnel")
/// Longer in the background than this, iOS has most likely taken the
/// listening sockets away while their listeners still read as ready.
private let staleAfterBackground: TimeInterval = 10

/// JavaScript side: `modules/plain-tunnel/src/PlainTunnel.ts`; which
/// addresses go through it: `src/platform/plainTunnel.ts`.
public final class PlainTunnelModule: Module {
  private let tunnels = PlainTunnels(queue: tunnelQueue)
  /// When the app last went to the background (read on `tunnelQueue`).
  private var backgroundSince: Date?

  public func definition() -> ModuleDefinition {
    Name("PlainTunnel")

    AsyncFunction("open") { (host: String, port: Int, promise: Promise) in
      guard !host.isEmpty, let target = UInt16(exactly: port), target > 0 else {
        promise.reject("ERR_PLAIN_TUNNEL_TARGET", "The tunnel target is not a valid host and port")
        return
      }
      tunnelQueue.async {
        self.tunnels.open(host: host, port: target) { result in
          switch result {
          case .success(let bound): promise.resolve(Int(bound))
          case .failure(let error): promise.reject("ERR_PLAIN_TUNNEL_LISTEN", error.localizedDescription)
          }
        }
      }
    }

    AsyncFunction("closeAll") { (promise: Promise) in
      tunnelQueue.async {
        self.tunnels.closeAll()
        promise.resolve(nil)
      }
    }

    // A suspended app loses its listening sockets, but the listeners may not
    // report it before the app asks for them again: the app would then dial
    // a port nothing listens on (connection refused) until they do. After a
    // longer stay in the background every tunnel starts over, so the next
    // `open` binds a fresh port; a quick switch away keeps live connections.
    OnAppEntersBackground {
      tunnelQueue.async { self.backgroundSince = Date() }
    }

    OnAppEntersForeground {
      tunnelQueue.async {
        defer { self.backgroundSince = nil }
        guard let since = self.backgroundSince, Date().timeIntervalSince(since) > staleAfterBackground else { return }
        self.tunnels.closeAll()
      }
    }

    OnDestroy {
      tunnelQueue.async { self.tunnels.closeAll() }
    }
  }
}
