@preconcurrency import ExpoModulesCore
import Foundation
import Network

/// Every listener, connection and request of the module lives on this queue.
private let serverQueue = DispatchQueue(label: "expo.modules.previewserver")

private let maxHeadBytes = 64 * 1024
private let maxBodyBytes = 16 * 1024 * 1024
/// Bytes a connection may hold unread (a pipelined or oversized request) before it is dropped.
private let maxBufferedBytes = maxBodyBytes + maxHeadBytes + 64 * 1024
private let idleTimeout: TimeInterval = 60

private func portInUseException(_ port: Int) -> Exception {
  return Exception(name: "PortInUseException", description: "Port \(port) is already in use on the loopback interface", code: "ERR_PORT_IN_USE")
}

private func startFailedException(_ reason: String) -> Exception {
  return Exception(name: "PreviewServerStartException", description: reason, code: "ERR_PREVIEW_SERVER_START")
}

private func isAddressInUse(_ error: NWError) -> Bool {
  if case .posix(let code) = error, code == .EADDRINUSE { return true }
  return false
}

/**
 A minimal HTTP/1.1 server bound to the loopback interface only. It parses
 requests (head ≤ 64 KiB, body ≤ 16 MiB, `content-length` or chunked) and
 hands each one to JavaScript (`onRequest`), which answers it with
 `respondHead` / `write` / `end` / `abort`. A connection serves one request at
 a time; WebSocket upgrades are refused with 501.
 */
public final class PreviewServerModule: Module {
  private var servers: [String: PreviewHTTPServer] = [:]
  private var requests: [String: PreviewHTTPConnection] = [:]
  private var nextRequest: UInt64 = 0

  public func definition() -> ModuleDefinition {
    Name("PreviewServer")

    Events("onRequest", "onClose")

    OnDestroy {
      serverQueue.async { self.stopAll() }
    }

    AsyncFunction("start") { (serverId: String, port: Int, promise: Promise) in
      self.start(serverId: serverId, port: port, promise: promise)
    }.runOnQueue(serverQueue)

    AsyncFunction("stop") { (serverId: String) in
      self.servers.removeValue(forKey: serverId)?.stop()
    }.runOnQueue(serverQueue)

    AsyncFunction("takeBody") { (requestId: String) -> Data in
      return self.requests[requestId]?.takeBody() ?? Data()
    }.runOnQueue(serverQueue)

    AsyncFunction("respondHead") { (requestId: String, status: Int, headers: [[String]], promise: Promise) in
      guard let connection = self.requests[requestId] else {
        promise.resolve()
        return
      }
      connection.respondHead(status: status, headers: headers, promise: promise)
    }.runOnQueue(serverQueue)

    AsyncFunction("write") { (requestId: String, chunk: Data, promise: Promise) in
      guard let connection = self.requests[requestId] else {
        promise.resolve()
        return
      }
      connection.write(chunk, promise: promise)
    }.runOnQueue(serverQueue)

    AsyncFunction("end") { (requestId: String, promise: Promise) in
      guard let connection = self.requests[requestId] else {
        promise.resolve()
        return
      }
      self.requests.removeValue(forKey: requestId)
      connection.end(promise: promise)
    }.runOnQueue(serverQueue)

    AsyncFunction("abort") { (requestId: String) in
      guard let connection = self.requests.removeValue(forKey: requestId) else { return }
      connection.abort()
    }.runOnQueue(serverQueue)
  }

  // MARK: - Called on serverQueue

  private func stopAll() {
    let all = servers.values
    servers.removeAll()
    for server in all { server.stop() }
  }

  private func start(serverId: String, port: Int, promise: Promise) {
    servers.removeValue(forKey: serverId)?.stop()
    guard port >= 0, port <= 65535 else {
      promise.reject(startFailedException("Invalid port \(port)"))
      return
    }
    let server = PreviewHTTPServer(id: serverId, module: self)
    // Registered at once, so a `stop` during the start cancels it.
    servers[serverId] = server
    server.start(port: port) { [weak self] result in
      switch result {
      case .success(let started):
        promise.resolve(["port": started.port, "ipv6": started.ipv6])
      case .failure(let error):
        if self?.servers[serverId] === server { self?.servers.removeValue(forKey: serverId) }
        server.stop()
        promise.reject(error)
      }
    }
  }

  fileprivate func register(_ connection: PreviewHTTPConnection) -> String {
    nextRequest += 1
    let requestId = "r\(nextRequest)"
    requests[requestId] = connection
    return requestId
  }

  fileprivate func emitRequest(serverId: String, requestId: String, method: String, target: String, headers: [[String]], bodyLength: Int) {
    sendEvent("onRequest", [
      "serverId": serverId,
      "requestId": requestId,
      "method": method,
      "target": target,
      "headers": headers,
      "bodyLength": bodyLength,
    ])
  }

  /// The connection closed while JavaScript still owned `requestId`.
  fileprivate func requestClosed(serverId: String, requestId: String) {
    guard requests.removeValue(forKey: requestId) != nil else { return }
    sendEvent("onClose", ["serverId": serverId, "requestId": requestId])
  }
}

// MARK: - Listener

private struct StartedServer {
  let port: Int
  let ipv6: Bool
}

private final class PreviewHTTPServer: @unchecked Sendable {
  let id: String
  private weak var module: PreviewServerModule?
  private var listeners: [NWListener] = []
  private var connections: [ObjectIdentifier: PreviewHTTPConnection] = [:]
  private var stopped = false

  init(id: String, module: PreviewServerModule) {
    self.id = id
    self.module = module
  }

  /// Binds 127.0.0.1 first (port 0 picks a free one), then ::1 on the same port.
  func start(port: Int, completion: @escaping (Result<StartedServer, Exception>) -> Void) {
    listen(host: .ipv4(.loopback), port: port) { [weak self] result in
      guard let self else { return }
      switch result {
      case .failure(let error):
        completion(.failure(isAddressInUse(error) ? portInUseException(port) : startFailedException(error.localizedDescription)))
      case .success(let v4):
        let bound = Int(v4.port?.rawValue ?? 0)
        guard !self.stopped, bound > 0 else {
          v4.cancel()
          completion(.failure(startFailedException("The listener has no port")))
          return
        }
        self.adopt(v4)
        self.listen(host: .ipv6(.loopback), port: bound) { [weak self] result in
          guard let self else { return }
          if self.stopped {
            if case .success(let v6) = result { v6.cancel() }
            completion(.failure(startFailedException("The server was stopped while starting")))
            return
          }
          switch result {
          case .success(let v6):
            self.adopt(v6)
            completion(.success(StartedServer(port: bound, ipv6: true)))
          case .failure(let error) where isAddressInUse(error):
            // Another app holds ::1 on this port: `localhost` could reach it.
            self.stop()
            completion(.failure(portInUseException(port == 0 ? bound : port)))
          case .failure:
            // No IPv6 loopback on this device: 127.0.0.1 alone.
            completion(.success(StartedServer(port: bound, ipv6: false)))
          }
        }
      }
    }
  }

  private func listen(host: NWEndpoint.Host, port: Int, completion: @escaping (Result<NWListener, NWError>) -> Void) {
    let parameters = NWParameters.tcp
    parameters.acceptLocalOnly = true
    parameters.allowLocalEndpointReuse = false
    let endpointPort = port == 0 ? NWEndpoint.Port.any : (NWEndpoint.Port(rawValue: UInt16(port)) ?? .any)
    parameters.requiredLocalEndpoint = .hostPort(host: host, port: endpointPort)
    let listener: NWListener
    do {
      listener = try NWListener(using: parameters)
    } catch let error as NWError {
      completion(.failure(error))
      return
    } catch {
      completion(.failure(.posix(.EINVAL)))
      return
    }
    var settled = false
    // Holds the listener strongly until it settles; `adopt` then replaces the handler.
    listener.stateUpdateHandler = { state in
      guard !settled else { return }
      switch state {
      case .ready:
        settled = true
        completion(.success(listener))
      case .failed(let error), .waiting(let error):
        settled = true
        listener.stateUpdateHandler = nil
        listener.cancel()
        completion(.failure(error))
      case .cancelled:
        settled = true
        listener.stateUpdateHandler = nil
        completion(.failure(.posix(.ECANCELED)))
      default:
        break
      }
    }
    listener.newConnectionHandler = { [weak self] connection in
      guard let self, !self.stopped else {
        connection.cancel()
        return
      }
      self.accept(connection)
    }
    listener.start(queue: serverQueue)
  }

  private func adopt(_ listener: NWListener) {
    listeners.append(listener)
    listener.stateUpdateHandler = { [weak listener] state in
      if case .failed = state { listener?.cancel() }
    }
  }

  private func accept(_ nw: NWConnection) {
    // Bound to loopback only; refuse anything else all the same.
    guard let module, Self.isLoopback(nw.endpoint) else {
      nw.cancel()
      return
    }
    let connection = PreviewHTTPConnection(nw: nw, server: self, module: module)
    connections[ObjectIdentifier(connection)] = connection
    connection.start()
  }

  private static func isLoopback(_ endpoint: NWEndpoint) -> Bool {
    guard case .hostPort(let host, _) = endpoint else { return false }
    switch host {
    case .ipv4(let address): return address.isLoopback
    case .ipv6(let address): return address.isLoopback || address.asIPv4?.isLoopback == true
    default: return false
    }
  }

  fileprivate func connectionClosed(_ connection: PreviewHTTPConnection) {
    connections.removeValue(forKey: ObjectIdentifier(connection))
  }

  func stop() {
    stopped = true
    for listener in listeners { listener.cancel() }
    listeners.removeAll()
    let open = Array(connections.values)
    connections.removeAll()
    for connection in open { connection.close() }
  }
}

// MARK: - Connection

private struct PendingRequest {
  let id: String
  let method: String
  let keepAlive: Bool
  var body: Data
  var headSent = false
  var chunked = false
  var bodyAllowed = true
}

private enum BodyFraming {
  case none
  case length(Int)
  case chunked
}

private enum ChunkedResult {
  case incomplete
  case invalid
  case tooLarge
  case complete(body: Data, consumed: Int)
}

private final class PreviewHTTPConnection: @unchecked Sendable {
  private let nw: NWConnection
  private weak var server: PreviewHTTPServer?
  private weak var module: PreviewServerModule?
  private var buffer = Data()
  private var request: PendingRequest?
  private var closed = false
  private var continueSent = false
  private var idleTimer: DispatchWorkItem?

  init(nw: NWConnection, server: PreviewHTTPServer, module: PreviewServerModule) {
    self.nw = nw
    self.server = server
    self.module = module
  }

  func start() {
    nw.stateUpdateHandler = { [weak self] state in
      switch state {
      case .failed, .cancelled:
        self?.close()
      default:
        break
      }
    }
    nw.start(queue: serverQueue)
    armIdleTimer()
    receive()
  }

  /// Keeps reading even while JavaScript answers, so a client that hangs up is noticed.
  private func receive() {
    nw.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
      guard let self, !self.closed else { return }
      if let data, !data.isEmpty {
        self.buffer.append(data)
        if self.buffer.count > maxBufferedBytes {
          self.reject(status: 413)
          return
        }
        if self.request == nil { self.process() }
      }
      if isComplete || error != nil {
        self.close()
        return
      }
      self.receive()
    }
  }

  private func armIdleTimer() {
    idleTimer?.cancel()
    let timer = DispatchWorkItem { [weak self] in
      guard let self, self.request == nil else { return }
      self.close()
    }
    idleTimer = timer
    serverQueue.asyncAfter(deadline: .now() + idleTimeout, execute: timer)
  }

  /// Parses the next request out of the buffer, when one is complete.
  private func process() {
    guard !closed, request == nil, !buffer.isEmpty else { return }
    idleTimer?.cancel()
    let separator = Data("\r\n\r\n".utf8)
    guard let headEnd = buffer.range(of: separator) else {
      if buffer.count > maxHeadBytes { reject(status: 431) } else { armIdleTimer() }
      return
    }
    let headLength = headEnd.lowerBound - buffer.startIndex
    if headLength > maxHeadBytes {
      reject(status: 431)
      return
    }
    let headData = buffer.subdata(in: buffer.startIndex..<headEnd.lowerBound)
    let bodyStart = headEnd.upperBound
    guard let head = String(data: headData, encoding: .utf8) ?? String(data: headData, encoding: .isoLatin1) else {
      reject(status: 400)
      return
    }
    var lines = head.components(separatedBy: "\r\n")
    // A stray CRLF before a request line is allowed (RFC 9112 §2.2).
    while lines.first == "" { lines.removeFirst() }
    guard let requestLine = lines.first else {
      reject(status: 400)
      return
    }
    let parts = requestLine.split(separator: " ", omittingEmptySubsequences: false)
    guard parts.count == 3, !parts[0].isEmpty, !parts[1].isEmpty, parts[2].hasPrefix("HTTP/1.") else {
      reject(status: 400)
      return
    }
    let method = String(parts[0])
    let target = String(parts[1])
    let version = String(parts[2])
    var headers: [[String]] = []
    for line in lines.dropFirst() {
      if line.first == " " || line.first == "\t" {
        reject(status: 400)
        return
      }
      guard let colon = line.firstIndex(of: ":") else {
        reject(status: 400)
        return
      }
      let name = String(line[..<colon])
      if name.isEmpty || name.contains(" ") || name.contains("\t") {
        reject(status: 400)
        return
      }
      let value = line[line.index(after: colon)...].trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
      headers.append([name, value])
    }
    let values = { (wanted: String) -> [String] in
      headers.filter { $0[0].lowercased() == wanted }.map { $0[1] }
    }
    let tokens = { (wanted: String) -> [String] in
      values(wanted).flatMap { $0.split(separator: ",") }.map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
    }

    if tokens("upgrade").contains(where: { $0.hasPrefix("websocket") }) {
      reject(status: 501)
      return
    }

    let connectionTokens = tokens("connection")
    let keepAlive = version == "HTTP/1.0" ? connectionTokens.contains("keep-alive") : !connectionTokens.contains("close")

    var framing = BodyFraming.none
    let transferCodings = tokens("transfer-encoding")
    if !transferCodings.isEmpty {
      guard transferCodings.last == "chunked" else {
        reject(status: 400)
        return
      }
      framing = .chunked
    } else {
      let lengths = Set(values("content-length").flatMap { $0.split(separator: ",") }.map { $0.trimmingCharacters(in: .whitespaces) })
      if lengths.count > 1 {
        reject(status: 400)
        return
      }
      if let raw = lengths.first {
        guard !raw.isEmpty, raw.allSatisfy({ $0.isASCII && $0.isNumber }), let length = Int(raw) else {
          reject(status: 400)
          return
        }
        if length > maxBodyBytes {
          reject(status: 413)
          return
        }
        if length > 0 { framing = .length(length) }
      }
    }

    var body = Data()
    var consumed = bodyStart - buffer.startIndex
    switch framing {
    case .none:
      break
    case .length(let length):
      let available = buffer.endIndex - bodyStart
      if available < length {
        sendContinueIfAsked(tokens("expect"))
        return
      }
      body = buffer.subdata(in: bodyStart..<(bodyStart + length))
      consumed += length
    case .chunked:
      switch parseChunked(from: bodyStart) {
      case .incomplete:
        sendContinueIfAsked(tokens("expect"))
        return
      case .invalid:
        reject(status: 400)
        return
      case .tooLarge:
        reject(status: 413)
        return
      case .complete(let joined, let length):
        body = joined
        consumed += length
      }
    }

    buffer.removeSubrange(buffer.startIndex..<(buffer.startIndex + consumed))
    buffer = Data(buffer)
    continueSent = false
    guard let module, let server else {
      close()
      return
    }
    let requestId = module.register(self)
    request = PendingRequest(id: requestId, method: method, keepAlive: keepAlive, body: body)
    module.emitRequest(serverId: server.id, requestId: requestId, method: method, target: target, headers: headers, bodyLength: body.count)
  }

  private func sendContinueIfAsked(_ expect: [String]) {
    guard !continueSent, expect.contains("100-continue") else { return }
    continueSent = true
    nw.send(content: Data("HTTP/1.1 100 Continue\r\n\r\n".utf8), completion: .contentProcessed { _ in })
  }

  /// Joins a chunked body starting at `start`; trailers are read and dropped.
  private func parseChunked(from start: Data.Index) -> ChunkedResult {
    var index = start
    var body = Data()
    let crlf = Data("\r\n".utf8)
    while true {
      guard let lineEnd = buffer.range(of: crlf, in: index..<buffer.endIndex) else {
        return buffer.endIndex - index > 1024 ? .invalid : .incomplete
      }
      guard let line = String(data: buffer.subdata(in: index..<lineEnd.lowerBound), encoding: .isoLatin1) else { return .invalid }
      let sizeText = line.split(separator: ";", maxSplits: 1, omittingEmptySubsequences: false).first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
      guard !sizeText.isEmpty, sizeText.count <= 8, let size = Int(sizeText, radix: 16) else { return .invalid }
      index = lineEnd.upperBound
      if size == 0 {
        // Trailer fields until an empty line.
        while true {
          guard let trailerEnd = buffer.range(of: crlf, in: index..<buffer.endIndex) else {
            return buffer.endIndex - index > maxHeadBytes ? .invalid : .incomplete
          }
          let empty = trailerEnd.lowerBound == index
          index = trailerEnd.upperBound
          if empty { return .complete(body: body, consumed: index - start) }
        }
      }
      if body.count + size > maxBodyBytes { return .tooLarge }
      guard buffer.endIndex - index >= size + 2 else { return .incomplete }
      body.append(buffer.subdata(in: index..<(index + size)))
      index += size
      guard buffer.subdata(in: index..<(index + 2)) == crlf else { return .invalid }
      index += 2
    }
  }

  /// Answers a request JavaScript never sees, and closes the connection.
  private func reject(status: Int) {
    guard !closed else { return }
    let head = "HTTP/1.1 \(status) \(reasonPhrase(status))\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
    nw.send(content: Data(head.utf8), contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [weak self] _ in
      self?.close()
    })
  }

  func takeBody() -> Data {
    guard var current = request else { return Data() }
    let body = current.body
    current.body = Data()
    request = current
    return body
  }

  func respondHead(status: Int, headers: [[String]], promise: Promise) {
    guard var current = request, !current.headSent, !closed else {
      promise.resolve()
      return
    }
    let bodyAllowed = current.method.uppercased() != "HEAD" && !(100...199).contains(status) && status != 204 && status != 304
    var hasLength = false
    var head = "HTTP/1.1 \(status) \(reasonPhrase(status))\r\n"
    for pair in headers where pair.count == 2 {
      let name = pair[0]
      let lower = name.lowercased()
      if lower == "connection" || lower == "keep-alive" || lower == "transfer-encoding" { continue }
      // A header that would split the head is dropped, never sent.
      if name.isEmpty || name.contains(where: { $0 == "\r" || $0 == "\n" || $0 == ":" || $0 == " " }) { continue }
      if pair[1].contains(where: { $0 == "\r" || $0 == "\n" }) { continue }
      if lower == "content-length" { hasLength = true }
      head += "\(name): \(pair[1])\r\n"
    }
    current.bodyAllowed = bodyAllowed
    current.chunked = bodyAllowed && !hasLength
    if current.chunked { head += "transfer-encoding: chunked\r\n" }
    head += "connection: \(current.keepAlive ? "keep-alive" : "close")\r\n\r\n"
    current.headSent = true
    request = current
    send(Data(head.utf8), promise: promise)
  }

  func write(_ chunk: Data, promise: Promise) {
    guard let current = request, current.headSent, current.bodyAllowed, !chunk.isEmpty, !closed else {
      promise.resolve()
      return
    }
    if current.chunked {
      var framed = Data(String(chunk.count, radix: 16).utf8)
      framed.append(Data("\r\n".utf8))
      framed.append(chunk)
      framed.append(Data("\r\n".utf8))
      send(framed, promise: promise)
    } else {
      send(chunk, promise: promise)
    }
  }

  /// Finishes the response; the request id was already released by the module.
  func end(promise: Promise) {
    guard let current = request, !closed else {
      promise.resolve()
      return
    }
    request = nil
    var tail = Data()
    if !current.headSent {
      // JavaScript ended without a head: an empty 502 rather than a hung page.
      tail.append(Data("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".utf8))
      nw.send(content: tail, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [weak self] _ in
        promise.resolve()
        self?.close()
      })
      return
    }
    if current.chunked { tail.append(Data("0\r\n\r\n".utf8)) }
    let finish = { [weak self] in
      guard let self, !self.closed else { return }
      if current.keepAlive {
        self.armIdleTimer()
        self.process()
      } else {
        self.close()
      }
    }
    if tail.isEmpty {
      promise.resolve()
      finish()
      return
    }
    nw.send(content: tail, completion: .contentProcessed { error in
      if let error {
        promise.reject(Exception(name: "PreviewServerWriteException", description: error.localizedDescription, code: "ERR_PREVIEW_SERVER_WRITE"))
      } else {
        promise.resolve()
      }
      finish()
    })
  }

  /// Drops the connection; the request id was already released by the module.
  func abort() {
    request = nil
    close()
  }

  private func send(_ data: Data, promise: Promise) {
    nw.send(content: data, completion: .contentProcessed { error in
      if let error {
        promise.reject(Exception(name: "PreviewServerWriteException", description: error.localizedDescription, code: "ERR_PREVIEW_SERVER_WRITE"))
      } else {
        promise.resolve()
      }
    })
  }

  func close() {
    guard !closed else { return }
    closed = true
    idleTimer?.cancel()
    idleTimer = nil
    nw.stateUpdateHandler = nil
    nw.cancel()
    buffer = Data()
    if let current = request {
      request = nil
      if let server { module?.requestClosed(serverId: server.id, requestId: current.id) }
    }
    server?.connectionClosed(self)
  }
}

private func reasonPhrase(_ status: Int) -> String {
  switch status {
  case 100: return "Continue"
  case 101: return "Switching Protocols"
  case 200: return "OK"
  case 201: return "Created"
  case 202: return "Accepted"
  case 204: return "No Content"
  case 206: return "Partial Content"
  case 301: return "Moved Permanently"
  case 302: return "Found"
  case 303: return "See Other"
  case 304: return "Not Modified"
  case 307: return "Temporary Redirect"
  case 308: return "Permanent Redirect"
  case 400: return "Bad Request"
  case 401: return "Unauthorized"
  case 403: return "Forbidden"
  case 404: return "Not Found"
  case 405: return "Method Not Allowed"
  case 409: return "Conflict"
  case 413: return "Content Too Large"
  case 415: return "Unsupported Media Type"
  case 422: return "Unprocessable Content"
  case 429: return "Too Many Requests"
  case 431: return "Request Header Fields Too Large"
  case 500: return "Internal Server Error"
  case 501: return "Not Implemented"
  case 502: return "Bad Gateway"
  case 503: return "Service Unavailable"
  case 504: return "Gateway Timeout"
  default: return "Status"
  }
}
