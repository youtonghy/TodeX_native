package expo.modules.previewserver

import android.system.ErrnoException
import android.system.OsConstants
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.BindException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.ArrayDeque
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ThreadFactory
import java.util.concurrent.atomic.AtomicLong

private const val MAX_HEAD_BYTES = 64 * 1024
private const val MAX_BODY_BYTES = 16 * 1024 * 1024
/** Bytes a connection may hold unread (a pipelined or oversized request) before it is dropped. */
private const val MAX_BUFFERED_BYTES = MAX_BODY_BYTES + MAX_HEAD_BYTES + 64 * 1024
private const val IDLE_TIMEOUT_MS = 60_000

private class PortInUseException(port: Int) :
  CodedException("ERR_PORT_IN_USE", "Port $port is already in use on the loopback interface", null)

private class StartFailedException(message: String, cause: Throwable?) :
  CodedException("ERR_PREVIEW_SERVER_START", message, cause)

private class WriteFailedException(cause: Throwable) :
  CodedException("ERR_PREVIEW_SERVER_WRITE", cause.message ?: "write failed", cause)

private fun isAddressInUse(error: Throwable): Boolean {
  var current: Throwable? = error
  while (current != null) {
    if (current is ErrnoException && current.errno == OsConstants.EADDRINUSE) return true
    if (current.message?.contains("EADDRINUSE") == true || current.message?.contains("in use", ignoreCase = true) == true) return true
    current = current.cause
  }
  return false
}

/**
 * A minimal HTTP/1.1 server bound to the loopback interface only. It parses
 * requests (head ≤ 64 KiB, body ≤ 16 MiB, `content-length` or chunked) and
 * hands each one to JavaScript (`onRequest`), which answers it with
 * `respondHead` / `write` / `end` / `abort`. A connection serves one request
 * at a time; WebSocket upgrades are refused with 501.
 */
class PreviewServerModule : Module() {
  private val servers = ConcurrentHashMap<String, PreviewHttpServer>()
  private val requests = ConcurrentHashMap<String, PreviewHttpConnection>()
  private val nextRequest = AtomicLong(0)
  private val threads: ExecutorService = Executors.newCachedThreadPool(object : ThreadFactory {
    private val count = AtomicLong(0)
    override fun newThread(runnable: Runnable) = Thread(runnable, "PreviewServer-${count.incrementAndGet()}").apply { isDaemon = true }
  })

  override fun definition() = ModuleDefinition {
    Name("PreviewServer")

    Events("onRequest", "onClose")

    OnDestroy {
      stopAll()
      threads.shutdown()
    }

    AsyncFunction("start") { serverId: String, port: Int, promise: Promise ->
      start(serverId, port, promise)
    }

    AsyncFunction("stop") { serverId: String ->
      servers.remove(serverId)?.stop()
      Unit
    }

    AsyncFunction("takeBody") { requestId: String ->
      requests[requestId]?.takeBody() ?: ByteArray(0)
    }

    AsyncFunction("respondHead") { requestId: String, status: Int, headers: List<List<String>>, promise: Promise ->
      val connection = requests[requestId]
      if (connection == null) promise.resolve() else connection.respondHead(status, headers, promise)
    }

    AsyncFunction("write") { requestId: String, chunk: ByteArray, promise: Promise ->
      val connection = requests[requestId]
      if (connection == null) promise.resolve() else connection.write(chunk, promise)
    }

    AsyncFunction("end") { requestId: String, promise: Promise ->
      val connection = requests.remove(requestId)
      if (connection == null) promise.resolve() else connection.end(promise)
    }

    AsyncFunction("abort") { requestId: String ->
      requests.remove(requestId)?.abort()
      Unit
    }
  }

  private fun stopAll() {
    val all = servers.values.toList()
    servers.clear()
    all.forEach { it.stop() }
  }

  private fun start(serverId: String, port: Int, promise: Promise) {
    servers.remove(serverId)?.stop()
    if (port < 0 || port > 65535) {
      promise.reject(StartFailedException("Invalid port $port", null))
      return
    }
    val server = PreviewHttpServer(serverId, this)
    // Registered at once, so a `stop` during the start cancels it.
    servers[serverId] = server
    try {
      val started = server.start(port)
      promise.resolve(mapOf("port" to started.first, "ipv6" to started.second))
    } catch (error: CodedException) {
      servers.remove(serverId, server)
      server.stop()
      promise.reject(error)
    }
  }

  internal fun execute(task: Runnable) {
    threads.execute(task)
  }

  internal fun executor(): Executor = threads

  internal fun register(connection: PreviewHttpConnection): String {
    val requestId = "r${nextRequest.incrementAndGet()}"
    requests[requestId] = connection
    return requestId
  }

  internal fun emitRequest(serverId: String, requestId: String, method: String, target: String, headers: List<List<String>>, bodyLength: Int) {
    sendEvent(
      "onRequest",
      mapOf(
        "serverId" to serverId,
        "requestId" to requestId,
        "method" to method,
        "target" to target,
        "headers" to headers,
        "bodyLength" to bodyLength,
      ),
    )
  }

  /** The connection closed while JavaScript still owned `requestId`. */
  internal fun requestClosed(serverId: String, requestId: String) {
    if (requests.remove(requestId) == null) return
    sendEvent("onClose", mapOf("serverId" to serverId, "requestId" to requestId))
  }
}

internal class PreviewHttpServer(val id: String, private val module: PreviewServerModule) {
  private val sockets = mutableListOf<ServerSocket>()
  private val connections = ConcurrentHashMap.newKeySet<PreviewHttpConnection>()

  @Volatile
  private var stopped = false

  /** Binds 127.0.0.1 first (port 0 picks a free one), then ::1 on the same port; returns (port, ipv6). */
  fun start(port: Int): Pair<Int, Boolean> {
    val v4 = bind(InetAddress.getByName("127.0.0.1"), port, port)
    val bound = v4.localPort
    adopt(v4)
    val ipv6 = try {
      adopt(bind(InetAddress.getByName("::1"), bound, if (port == 0) bound else port))
      true
    } catch (error: PortInUseException) {
      // Another app holds ::1 on this port: `localhost` could reach it.
      throw error
    } catch (error: CodedException) {
      // No IPv6 loopback on this device: 127.0.0.1 alone.
      false
    }
    if (stopped) throw StartFailedException("The server was stopped while starting", null)
    return Pair(bound, ipv6)
  }

  private fun bind(address: InetAddress, port: Int, reportedPort: Int): ServerSocket {
    val socket = ServerSocket()
    try {
      socket.reuseAddress = false
      socket.bind(InetSocketAddress(address, port), 64)
      return socket
    } catch (error: IOException) {
      runCatching { socket.close() }
      if (error is BindException && isAddressInUse(error)) throw PortInUseException(reportedPort)
      if (isAddressInUse(error)) throw PortInUseException(reportedPort)
      throw StartFailedException(error.message ?: "bind failed", error)
    }
  }

  private fun adopt(socket: ServerSocket) {
    synchronized(sockets) {
      if (stopped) {
        runCatching { socket.close() }
        throw StartFailedException("The server was stopped while starting", null)
      }
      sockets.add(socket)
    }
    module.execute {
      while (!stopped && !socket.isClosed) {
        val client = try {
          socket.accept()
        } catch (_: IOException) {
          break
        }
        if (stopped) {
          runCatching { client.close() }
          break
        }
        // Bound to loopback only; refuse anything else all the same.
        if (client.inetAddress?.isLoopbackAddress != true) {
          runCatching { client.close() }
          continue
        }
        val connection = PreviewHttpConnection(client, this, module)
        connections.add(connection)
        module.execute { connection.run() }
      }
    }
  }

  fun connectionClosed(connection: PreviewHttpConnection) {
    connections.remove(connection)
  }

  fun stop() {
    stopped = true
    synchronized(sockets) {
      sockets.forEach { runCatching { it.close() } }
      sockets.clear()
    }
    connections.toList().forEach { it.close() }
    connections.clear()
  }
}

/** Runs tasks one at a time, in order, on the shared pool (a connection's writes). */
private class SerialExecutor(private val executor: Executor) : Executor {
  private val tasks = ArrayDeque<Runnable>()
  private var active: Runnable? = null

  @Synchronized
  override fun execute(command: Runnable) {
    tasks.add(Runnable {
      try {
        command.run()
      } finally {
        scheduleNext()
      }
    })
    if (active == null) scheduleNext()
  }

  @Synchronized
  private fun scheduleNext() {
    active = tasks.poll()
    active?.let { executor.execute(it) }
  }
}

private class PendingRequest(
  val id: String,
  val method: String,
  val keepAlive: Boolean,
  var body: ByteArray,
) {
  var headSent = false
  var chunked = false
  var bodyAllowed = true
}

private sealed class Parsed {
  object Incomplete : Parsed()
  class Reject(val status: Int) : Parsed()
  class Complete(val body: ByteArray, val consumed: Int) : Parsed()
}

internal class PreviewHttpConnection(
  private val socket: Socket,
  private val server: PreviewHttpServer,
  private val module: PreviewServerModule,
) {
  private val lock = Object()
  private val writer = SerialExecutor(module.executor())
  private var buffer = ByteArray(16 * 1024)
  private var length = 0
  private var request: PendingRequest? = null
  private var closed = false
  private var continueSent = false
  private lateinit var output: OutputStream

  /** The reader: keeps reading even while JavaScript answers, so a client that hangs up is noticed. */
  fun run() {
    val input: InputStream
    try {
      socket.tcpNoDelay = true
      socket.soTimeout = IDLE_TIMEOUT_MS
      input = socket.getInputStream()
      output = socket.getOutputStream()
    } catch (_: IOException) {
      close()
      return
    }
    val chunk = ByteArray(64 * 1024)
    while (true) {
      val read = try {
        input.read(chunk)
      } catch (_: SocketTimeoutException) {
        val idle = synchronized(lock) { request == null && length == 0 }
        if (idle) break else continue
      } catch (_: IOException) {
        break
      }
      if (read < 0) break
      synchronized(lock) {
        if (closed) return
        append(chunk, read)
        if (length > MAX_BUFFERED_BYTES) {
          rejectLocked(413)
          return
        }
        if (request == null) processLocked()
      }
    }
    close()
  }

  private fun append(bytes: ByteArray, count: Int) {
    if (length + count > buffer.size) {
      var size = buffer.size * 2
      while (size < length + count) size *= 2
      buffer = buffer.copyOf(size)
    }
    System.arraycopy(bytes, 0, buffer, length, count)
    length += count
  }

  private fun consume(count: Int) {
    System.arraycopy(buffer, count, buffer, 0, length - count)
    length -= count
  }

  private fun indexOf(pattern: ByteArray, from: Int, to: Int = length): Int {
    var index = from
    while (index <= to - pattern.size) {
      var matches = true
      for (offset in pattern.indices) {
        if (buffer[index + offset] != pattern[offset]) {
          matches = false
          break
        }
      }
      if (matches) return index
      index += 1
    }
    return -1
  }

  /** Parses the next request out of the buffer, when one is complete. Holds `lock`. */
  private fun processLocked() {
    if (closed || request != null || length == 0) return
    val headEnd = indexOf(CRLF_CRLF, 0, minOf(length, MAX_HEAD_BYTES + 4))
    if (headEnd < 0) {
      if (length > MAX_HEAD_BYTES) rejectLocked(431)
      return
    }
    val head = String(buffer, 0, headEnd, Charsets.ISO_8859_1)
    val bodyStart = headEnd + 4
    val lines = head.split("\r\n").dropWhile { it.isEmpty() }
    val requestLine = lines.firstOrNull() ?: return rejectLocked(400)
    val parts = requestLine.split(" ")
    if (parts.size != 3 || parts[0].isEmpty() || parts[1].isEmpty() || !parts[2].startsWith("HTTP/1.")) return rejectLocked(400)
    val method = parts[0]
    // The request-target stays as sent; it is ASCII on the wire, UTF-8 when not.
    val target = String(parts[1].toByteArray(Charsets.ISO_8859_1), Charsets.UTF_8)
    val version = parts[2]
    val headers = ArrayList<List<String>>()
    for (line in lines.drop(1)) {
      if (line.startsWith(" ") || line.startsWith("\t")) return rejectLocked(400)
      val colon = line.indexOf(':')
      if (colon <= 0) return rejectLocked(400)
      val name = line.substring(0, colon)
      if (name.contains(' ') || name.contains('\t')) return rejectLocked(400)
      val value = String(line.substring(colon + 1).trim(' ', '\t').toByteArray(Charsets.ISO_8859_1), Charsets.UTF_8)
      headers.add(listOf(name, value))
    }
    fun values(wanted: String) = headers.filter { it[0].equals(wanted, ignoreCase = true) }.map { it[1] }
    fun tokens(wanted: String) = values(wanted).flatMap { it.split(',') }.map { it.trim().lowercase() }

    if (tokens("upgrade").any { it.startsWith("websocket") }) return rejectLocked(501)

    val connectionTokens = tokens("connection")
    val keepAlive = if (version == "HTTP/1.0") "keep-alive" in connectionTokens else "close" !in connectionTokens

    val transferCodings = tokens("transfer-encoding")
    val parsed: Parsed = if (transferCodings.isNotEmpty()) {
      if (transferCodings.last() != "chunked") return rejectLocked(400)
      parseChunked(bodyStart)
    } else {
      val lengths = values("content-length").flatMap { it.split(',') }.map { it.trim() }.toSet()
      if (lengths.size > 1) return rejectLocked(400)
      val raw = lengths.firstOrNull()
      val bodyLength = when {
        raw == null -> 0
        raw.isEmpty() || !raw.all { it in '0'..'9' } || raw.length > 10 -> return rejectLocked(400)
        else -> raw.toLong().let { if (it > MAX_BODY_BYTES) return rejectLocked(413) else it.toInt() }
      }
      when {
        bodyLength == 0 -> Parsed.Complete(ByteArray(0), 0)
        length - bodyStart < bodyLength -> Parsed.Incomplete
        else -> Parsed.Complete(buffer.copyOfRange(bodyStart, bodyStart + bodyLength), bodyLength)
      }
    }
    when (parsed) {
      is Parsed.Incomplete -> {
        if (!continueSent && "100-continue" in tokens("expect")) {
          continueSent = true
          writer.execute { runCatching { output.write(CONTINUE); output.flush() } }
        }
        return
      }
      is Parsed.Reject -> return rejectLocked(parsed.status)
      is Parsed.Complete -> {
        consume(bodyStart + parsed.consumed)
        continueSent = false
        val requestId = module.register(this)
        request = PendingRequest(requestId, method, keepAlive, parsed.body)
        module.emitRequest(server.id, requestId, method, target, headers, parsed.body.size)
      }
    }
  }

  /** Joins a chunked body starting at `start`; trailers are read and dropped. */
  private fun parseChunked(start: Int): Parsed {
    var index = start
    val body = java.io.ByteArrayOutputStream()
    while (true) {
      val lineEnd = indexOf(CRLF, index)
      if (lineEnd < 0) return if (length - index > 1024) Parsed.Reject(400) else Parsed.Incomplete
      val line = String(buffer, index, lineEnd - index, Charsets.ISO_8859_1)
      val sizeText = line.substringBefore(';').trim()
      if (sizeText.isEmpty() || sizeText.length > 8) return Parsed.Reject(400)
      val size = sizeText.toIntOrNull(16) ?: return Parsed.Reject(400)
      index = lineEnd + 2
      if (size == 0) {
        // Trailer fields until an empty line.
        while (true) {
          val trailerEnd = indexOf(CRLF, index)
          if (trailerEnd < 0) return if (length - index > MAX_HEAD_BYTES) Parsed.Reject(400) else Parsed.Incomplete
          val empty = trailerEnd == index
          index = trailerEnd + 2
          if (empty) return Parsed.Complete(body.toByteArray(), index - start)
        }
      }
      if (body.size() + size > MAX_BODY_BYTES) return Parsed.Reject(413)
      if (length - index < size + 2) return Parsed.Incomplete
      body.write(buffer, index, size)
      index += size
      if (buffer[index] != '\r'.code.toByte() || buffer[index + 1] != '\n'.code.toByte()) return Parsed.Reject(400)
      index += 2
    }
  }

  /** Answers a request JavaScript never sees, and closes the connection. Holds `lock`. */
  private fun rejectLocked(status: Int) {
    if (closed) return
    val head = "HTTP/1.1 $status ${reasonPhrase(status)}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".toByteArray(Charsets.ISO_8859_1)
    writer.execute {
      runCatching { output.write(head); output.flush() }
      close()
    }
  }

  fun takeBody(): ByteArray = synchronized(lock) {
    val current = request ?: return ByteArray(0)
    val body = current.body
    current.body = ByteArray(0)
    body
  }

  fun respondHead(status: Int, headers: List<List<String>>, promise: Promise) {
    val bytes = synchronized(lock) {
      val current = request
      if (current == null || current.headSent || closed) {
        promise.resolve()
        return
      }
      val bodyAllowed = !current.method.equals("HEAD", ignoreCase = true) && status !in 100..199 && status != 204 && status != 304
      var hasLength = false
      val head = StringBuilder("HTTP/1.1 $status ${reasonPhrase(status)}\r\n")
      for (pair in headers) {
        if (pair.size != 2) continue
        val name = pair[0]
        val lower = name.lowercase()
        if (lower == "connection" || lower == "keep-alive" || lower == "transfer-encoding") continue
        // A header that would split the head is dropped, never sent.
        if (name.isEmpty() || name.any { it == '\r' || it == '\n' || it == ':' || it == ' ' }) continue
        if (pair[1].any { it == '\r' || it == '\n' }) continue
        if (lower == "content-length") hasLength = true
        head.append(name).append(": ").append(pair[1]).append("\r\n")
      }
      current.bodyAllowed = bodyAllowed
      current.chunked = bodyAllowed && !hasLength
      if (current.chunked) head.append("transfer-encoding: chunked\r\n")
      head.append("connection: ").append(if (current.keepAlive) "keep-alive" else "close").append("\r\n\r\n")
      current.headSent = true
      head.toString().toByteArray(Charsets.UTF_8)
    }
    send(bytes, promise)
  }

  fun write(chunk: ByteArray, promise: Promise) {
    val framed = synchronized(lock) {
      val current = request
      if (current == null || !current.headSent || !current.bodyAllowed || chunk.isEmpty() || closed) {
        promise.resolve()
        return
      }
      if (current.chunked) {
        val prefix = "${Integer.toHexString(chunk.size)}\r\n".toByteArray(Charsets.ISO_8859_1)
        prefix + chunk + CRLF
      } else {
        chunk
      }
    }
    send(framed, promise)
  }

  /** Finishes the response; the request id was already released by the module. */
  fun end(promise: Promise) {
    val (current, tail) = synchronized(lock) {
      val current = request
      if (current == null || closed) {
        promise.resolve()
        return
      }
      request = null
      current to when {
        // JavaScript ended without a head: an empty 502 rather than a hung page.
        !current.headSent -> "HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".toByteArray(Charsets.ISO_8859_1)
        current.chunked -> "0\r\n\r\n".toByteArray(Charsets.ISO_8859_1)
        else -> ByteArray(0)
      }
    }
    writer.execute {
      try {
        if (tail.isNotEmpty()) {
          output.write(tail)
          output.flush()
        }
        promise.resolve()
      } catch (error: IOException) {
        promise.reject(WriteFailedException(error))
        close()
        return@execute
      }
      if (current.keepAlive && current.headSent) {
        synchronized(lock) { processLocked() }
      } else {
        close()
      }
    }
  }

  /** Drops the connection; the request id was already released by the module. */
  fun abort() {
    synchronized(lock) { request = null }
    close()
  }

  private fun send(bytes: ByteArray, promise: Promise) {
    writer.execute {
      try {
        output.write(bytes)
        output.flush()
        promise.resolve()
      } catch (error: IOException) {
        promise.reject(WriteFailedException(error))
        close()
      }
    }
  }

  fun close() {
    val outstanding = synchronized(lock) {
      if (closed) return
      closed = true
      length = 0
      val current = request
      request = null
      current
    }
    runCatching { socket.close() }
    if (outstanding != null) module.requestClosed(server.id, outstanding.id)
    server.connectionClosed(this)
  }

  private companion object {
    val CRLF = "\r\n".toByteArray(Charsets.ISO_8859_1)
    val CRLF_CRLF = "\r\n\r\n".toByteArray(Charsets.ISO_8859_1)
    val CONTINUE = "HTTP/1.1 100 Continue\r\n\r\n".toByteArray(Charsets.ISO_8859_1)
  }
}

private fun reasonPhrase(status: Int): String = when (status) {
  100 -> "Continue"
  101 -> "Switching Protocols"
  200 -> "OK"
  201 -> "Created"
  202 -> "Accepted"
  204 -> "No Content"
  206 -> "Partial Content"
  301 -> "Moved Permanently"
  302 -> "Found"
  303 -> "See Other"
  304 -> "Not Modified"
  307 -> "Temporary Redirect"
  308 -> "Permanent Redirect"
  400 -> "Bad Request"
  401 -> "Unauthorized"
  403 -> "Forbidden"
  404 -> "Not Found"
  405 -> "Method Not Allowed"
  409 -> "Conflict"
  413 -> "Content Too Large"
  415 -> "Unsupported Media Type"
  422 -> "Unprocessable Content"
  429 -> "Too Many Requests"
  431 -> "Request Header Fields Too Large"
  500 -> "Internal Server Error"
  501 -> "Not Implemented"
  502 -> "Bad Gateway"
  503 -> "Service Unavailable"
  504 -> "Gateway Timeout"
  else -> "Status"
}
