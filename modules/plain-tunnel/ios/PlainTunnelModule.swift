import ExpoModulesCore

private let tunnelQueue = DispatchQueue(label: "expo.modules.plaintunnel")

/// JavaScript side: `modules/plain-tunnel/src/PlainTunnel.ts`; which
/// addresses go through it: `src/platform/plainTunnel.ts`.
public final class PlainTunnelModule: Module {
  private let tunnels = PlainTunnels(queue: tunnelQueue)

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

    OnDestroy {
      tunnelQueue.async { self.tunnels.closeAll() }
    }
  }
}
