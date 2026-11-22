import Foundation
import Network

/// Forwards loopback connections byte for byte to a backend that App
/// Transport Security keeps `URLSession` from reaching: a public address
/// over plain HTTP. Network.framework is outside ATS, and `127.0.0.1` is
/// inside the app's `NSAllowsLocalNetworking`, so the app's own requests go
/// to the loopback listener and from there, unchanged, to the backend. The
/// bytes are the sealed transport's: the pinned backend key still
/// authenticates and encrypts everything. The one change is the `Host`
/// header of each connection's first request, put back to the backend's own
/// address: it reads `127.0.0.1:<port>` after the detour, and a transparent
/// proxy on the way that routes a connection by its first request's `Host`
/// (a router's traffic sniffer, say) would send it to loopback.
///
/// All state lives on `queue`.
final class PlainTunnels: @unchecked Sendable {
  let queue: DispatchQueue
  private var tunnels: [String: PlainTunnel] = [:]

  init(queue: DispatchQueue) {
    self.queue = queue
  }

  /// The loopback port forwarding to `host:port`, reusing a listener that is
  /// still up. Call on `queue`.
  func open(host: String, port: UInt16, completion: @escaping (Result<UInt16, Error>) -> Void) {
    let key = "\(host.lowercased())|\(port)"
    if let tunnel = tunnels[key], let bound = tunnel.readyPort {
      completion(.success(bound))
      return
    }
    tunnels[key]?.close()
    let tunnel = PlainTunnel(host: host, port: port, queue: queue)
    tunnels[key] = tunnel
    tunnel.start { [weak self, weak tunnel] result in
      if case .failure = result, let self, let tunnel, self.tunnels[key] === tunnel {
        self.tunnels[key] = nil
      }
      completion(result)
    }
  }

  /// Call on `queue`.
  func closeAll() {
    tunnels.values.forEach { $0.close() }
    tunnels = [:]
  }
}

enum PlainTunnelError: LocalizedError {
  case invalidTarget
  case listenFailed(String)

  var errorDescription: String? {
    switch self {
    case .invalidTarget: return "The tunnel target is not a valid host and port"
    case .listenFailed(let reason): return "The tunnel could not listen on 127.0.0.1: \(reason)"
    }
  }
}

/// One listener on 127.0.0.1 (a free port) for one backend address.
final class PlainTunnel: @unchecked Sendable {
  private let host: NWEndpoint.Host
  private let port: NWEndpoint.Port?
  /// `Host` header value of the backend's address (`host[:port]`).
  private let authority: String
  private let queue: DispatchQueue
  private var listener: NWListener?
  private var pipes: [ObjectIdentifier: PlainPipe] = [:]
  private var closed = false

  init(host: String, port: UInt16, queue: DispatchQueue) {
    self.host = NWEndpoint.Host(host)
    self.port = NWEndpoint.Port(rawValue: port)
    let name = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
    self.authority = port == 80 ? name : "\(name):\(port)"
    self.queue = queue
  }

  /// The bound port while the listener is up (iOS cancels listeners of a
  /// suspended app: the next `open` then starts a new one).
  var readyPort: UInt16? {
    guard !closed, let listener, case .ready = listener.state else { return nil }
    return listener.port?.rawValue
  }

  func start(completion: @escaping (Result<UInt16, Error>) -> Void) {
    guard let port, port.rawValue > 0 else {
      completion(.failure(PlainTunnelError.invalidTarget))
      return
    }
    let parameters = NWParameters.tcp
    // Bound to 127.0.0.1 and checked per connection below. Not
    // `acceptLocalOnly`: on iOS it turns loopback connections away too
    // ("Ignoring non-local connection from 127.0.0.1").
    parameters.allowLocalEndpointReuse = false
    parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
    let listener: NWListener
    do {
      listener = try NWListener(using: parameters)
    } catch {
      completion(.failure(PlainTunnelError.listenFailed(error.localizedDescription)))
      return
    }
    self.listener = listener
    var settled = false
    listener.stateUpdateHandler = { [weak self] state in
      switch state {
      case .ready:
        guard !settled else { return }
        settled = true
        if let bound = listener.port?.rawValue, bound > 0 {
          completion(.success(bound))
        } else {
          self?.close()
          completion(.failure(PlainTunnelError.listenFailed("no port")))
        }
      case .failed(let error), .waiting(let error):
        listener.cancel()
        if !settled {
          settled = true
          completion(.failure(PlainTunnelError.listenFailed(error.localizedDescription)))
        }
      case .cancelled:
        if !settled {
          settled = true
          completion(.failure(PlainTunnelError.listenFailed("cancelled")))
        }
      default:
        break
      }
    }
    listener.newConnectionHandler = { [weak self] connection in
      guard let self, !self.closed, Self.isLoopback(connection.endpoint) else {
        connection.cancel()
        return
      }
      self.forward(connection)
    }
    listener.start(queue: queue)
  }

  func close() {
    closed = true
    listener?.stateUpdateHandler = nil
    listener?.newConnectionHandler = nil
    listener?.cancel()
    listener = nil
    let open = Array(pipes.values)
    pipes = [:]
    open.forEach { $0.close() }
  }

  private func forward(_ inbound: NWConnection) {
    guard let port else {
      inbound.cancel()
      return
    }
    let tcp = NWProtocolTCP.Options()
    // An address that does not answer fails the client's attempt soon, so
    // it moves on to its next address or a relay.
    tcp.connectionTimeout = 15
    let outbound = NWConnection(host: host, port: port, using: NWParameters(tls: nil, tcp: tcp))
    let pipe = PlainPipe(inbound: inbound, outbound: outbound, authority: authority, queue: queue)
    let id = ObjectIdentifier(pipe)
    pipes[id] = pipe
    pipe.onClose = { [weak self] in self?.pipes[id] = nil }
    pipe.start()
  }

  /// The listener only binds 127.0.0.1; refuse anything else all the same.
  static func isLoopback(_ endpoint: NWEndpoint) -> Bool {
    guard case .hostPort(let host, _) = endpoint else { return false }
    switch host {
    case .ipv4(let address): return address.isLoopback
    case .ipv6(let address): return address.isLoopback
    default: return false
    }
  }
}

/// Copies bytes both ways between the app's loopback connection and the
/// backend. Each direction reads again only once its last chunk was handed
/// to the other side (back-pressure); an end of stream is passed on as one;
/// the pair closes once both directions ended or either side failed.
final class PlainPipe: @unchecked Sendable {
  private let inbound: NWConnection
  private let outbound: NWConnection
  private let authority: String
  private let queue: DispatchQueue
  /// The first request's head, collected until its blank line.
  private var head: Data? = Data()
  private var finished = 0
  private var closed = false
  var onClose: (() -> Void)?

  private static let chunk = 64 * 1024
  /// A head longer than this is passed on unchanged.
  private static let maxHead = 16 * 1024

  init(inbound: NWConnection, outbound: NWConnection, authority: String, queue: DispatchQueue) {
    self.inbound = inbound
    self.outbound = outbound
    self.authority = authority
    self.queue = queue
  }

  func start() {
    for connection in [inbound, outbound] {
      connection.stateUpdateHandler = { [weak self] state in
        switch state {
        case .failed, .cancelled:
          self?.close()
        case .waiting:
          // No route to the backend (or the app lost the network): fail
          // now rather than hold the client's attempt open.
          self?.close()
        default:
          break
        }
      }
    }
    inbound.start(queue: queue)
    // Sends queue up until the backend connection is ready.
    outbound.start(queue: queue)
    relay(from: inbound, to: outbound)
    relay(from: outbound, to: inbound)
  }

  func close() {
    guard !closed else { return }
    closed = true
    for connection in [inbound, outbound] {
      connection.stateUpdateHandler = nil
      connection.cancel()
    }
    onClose?()
    onClose = nil
  }

  /// `data` with its request head's `Host` lines replaced by one naming
  /// `authority`, or nil while the head has not ended yet.
  static func rewritingHost(_ data: Data, to authority: String) -> Data? {
    guard let end = data.range(of: Data("\r\n\r\n".utf8)) else { return nil }
    let headBytes = data[data.startIndex..<end.lowerBound]
    guard let head = String(data: headBytes, encoding: .isoLatin1) else { return data }
    var lines = head.components(separatedBy: "\r\n")
    guard !lines.isEmpty else { return data }
    let isHost = { (line: String) in line.lowercased().hasPrefix("host:") }
    let fields = lines.dropFirst().filter { !isHost($0) }
    lines = [lines[0], "Host: \(authority)"] + fields
    guard var out = lines.joined(separator: "\r\n").data(using: .isoLatin1) else { return data }
    out.append(data[end.lowerBound...])
    return out
  }

  private func relay(from source: NWConnection, to target: NWConnection) {
    source.receive(minimumIncompleteLength: 1, maximumLength: Self.chunk) { [weak self] data, _, isComplete, error in
      guard let self, !self.closed else { return }
      if error != nil {
        self.close()
        return
      }
      let ended = {
        // Half-close: the other side learns this one is done sending.
        target.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in
          self.finished += 1
          if self.finished >= 2 { self.close() }
        })
      }
      guard var data, !data.isEmpty else {
        if let held = self.head, source === self.inbound, !held.isEmpty {
          // The client ended before a whole head: pass on what it sent.
          self.head = nil
          target.send(content: held, completion: .contentProcessed { _ in })
        }
        if isComplete { ended() } else { self.relay(from: source, to: target) }
        return
      }
      if source === self.inbound, var held = self.head {
        held.append(data)
        if let rewritten = Self.rewritingHost(held, to: self.authority) {
          self.head = nil
          data = rewritten
        } else if held.count > Self.maxHead || isComplete {
          self.head = nil
          data = held
        } else {
          self.head = held
          self.relay(from: source, to: target)
          return
        }
      }
      target.send(content: data, completion: .contentProcessed { [weak self] sendError in
        guard let self, !self.closed else { return }
        if sendError != nil {
          self.close()
        } else if isComplete {
          ended()
        } else {
          self.relay(from: source, to: target)
        }
      })
    }
  }
}
