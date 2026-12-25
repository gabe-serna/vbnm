import Foundation
import Network

enum LanConst {
  static let tcpType = "_bombparty._tcp"
  static let udpType = "_bombparty._udp"
  /// Hard cap for one TCP frame; anything larger is treated as a protocol error.
  static let maxFrame = 1 << 20
}

/// Wire format for TCP: 4-byte big-endian unsigned length, followed by that many payload bytes.
enum FrameCodec {
  static func encode(_ payload: Data) -> Data {
    var length = UInt32(payload.count).bigEndian
    var out = Data(bytes: &length, count: 4)
    out.append(payload)
    return out
  }
}

/// Incremental decoder: TCP delivers arbitrary chunks, so frames may be split or coalesced.
struct FrameDecoder {
  enum DecodeError: Error { case frameTooLarge(Int) }

  private var buffer = Data()

  mutating func feed(_ chunk: Data) throws -> [Data] {
    buffer.append(chunk)
    var frames: [Data] = []
    while buffer.count >= 4 {
      // Re-based copy so indices always start at 0.
      let header = [UInt8](buffer.prefix(4))
      let length = header.reduce(0) { ($0 << 8) | Int($1) }
      if length > LanConst.maxFrame { throw DecodeError.frameTooLarge(length) }
      let total = 4 + length
      if buffer.count < total { break }
      frames.append(Data(buffer[buffer.startIndex + 4 ..< buffer.startIndex + total]))
      buffer = Data(buffer.dropFirst(total))
    }
    return frames
  }
}

/// One TCP connection speaking length-prefixed frames (noDelay on).
final class FramedConnection {
  let connection: NWConnection
  private let queue: DispatchQueue
  private var decoder = FrameDecoder()
  private var finished = false

  var onReady: (() -> Void)?
  var onFrame: ((String) -> Void)?
  /// Called exactly once. `reason` is non-nil if the close was caused by an error.
  var onClosed: ((String?) -> Void)?

  static func tcpParameters() -> NWParameters {
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    tcp.enableKeepalive = true
    tcp.keepaliveIdle = 5
    tcp.keepaliveInterval = 2
    tcp.keepaliveCount = 3
    return NWParameters(tls: nil, tcp: tcp)
  }

  init(_ connection: NWConnection, queue: DispatchQueue) {
    self.connection = connection
    self.queue = queue
  }

  func start() {
    connection.stateUpdateHandler = { [weak self] state in
      guard let self = self else { return }
      switch state {
      case .ready:
        self.onReady?()
        self.receiveLoop()
      case .failed(let error):
        self.finish(reason: "\(error)")
      case .waiting(let error):
        // On a LAN there is nothing to wait for; most often this is "local network permission denied".
        self.finish(reason: "waiting: \(error)")
      case .cancelled:
        self.finish(reason: nil)
      default:
        break
      }
    }
    connection.start(queue: queue)
  }

  func send(_ text: String) {
    connection.send(
      content: FrameCodec.encode(Data(text.utf8)),
      completion: .contentProcessed { [weak self] error in
        if let error = error { self?.finish(reason: "send: \(error)") }
      })
  }

  func close() {
    finish(reason: nil)
  }

  private func receiveLoop() {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) {
      [weak self] data, _, isComplete, error in
      guard let self = self, !self.finished else { return }
      if let data = data, !data.isEmpty {
        do {
          for frame in try self.decoder.feed(data) {
            if let text = String(data: frame, encoding: .utf8) { self.onFrame?(text) }
          }
        } catch {
          self.finish(reason: "protocol: \(error)")
          return
        }
      }
      if let error = error {
        self.finish(reason: "\(error)")
      } else if isComplete {
        self.finish(reason: nil)
      } else {
        self.receiveLoop()
      }
    }
  }

  private func finish(reason: String?) {
    if finished { return }
    finished = true
    connection.stateUpdateHandler = nil
    connection.cancel()
    onClosed?(reason)
  }
}
