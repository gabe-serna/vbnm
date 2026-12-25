import Foundation
import Network

/// Client side: one framed TCP connection to the host plus one UDP flow to the host's UDP service.
/// The remote peer is always reported to JS as "host".
final class LanClient {
  static let hostPeerId = "host"

  private let queue: DispatchQueue
  private let emit: EventEmitter

  private var tcp: FramedConnection?
  private var udp: NWConnection?
  private var udpReady = false
  private var myPeerId: String?
  private var completion: ((Result<String, Error>) -> Void)?
  private var closed = false

  init(queue: DispatchQueue, emit: @escaping EventEmitter) {
    self.queue = queue
    self.emit = emit
  }

  func connect(to endpoint: NWEndpoint, completion: @escaping (Result<String, Error>) -> Void) {
    self.completion = completion
    let framed = FramedConnection(NWConnection(to: endpoint, using: FramedConnection.tcpParameters()), queue: queue)
    tcp = framed

    framed.onFrame = { [weak self] text in self?.handleFrame(text, endpoint: endpoint) }
    framed.onClosed = { [weak self] reason in
      guard let self = self else { return }
      let wasConnected = self.myPeerId != nil
      self.teardown()
      if let completion = self.takeCompletion() {
        completion(.failure(LanError(reason ?? "Connection closed before handshake")))
      } else if wasConnected {
        self.emit("onPeerDisconnected", ["peerId": LanClient.hostPeerId])
      }
    }
    framed.start()

    queue.asyncAfter(deadline: .now() + 8) { [weak self] in
      guard let self = self, let completion = self.takeCompletion() else { return }
      self.disconnect()
      completion(.failure(LanError("Timed out connecting to host")))
    }
  }

  func disconnect() {
    teardown()
  }

  func sendReliable(_ text: String) {
    tcp?.send(text)
  }

  func sendUnreliable(_ text: String) {
    guard udpReady else { return }  // before the UDP flow is up, typing packets are simply dropped
    udp?.send(content: Data(text.utf8), completion: .contentProcessed { _ in })
  }

  // MARK: private

  private func takeCompletion() -> ((Result<String, Error>) -> Void)? {
    let c = completion
    completion = nil
    return c
  }

  private func handleFrame(_ text: String, endpoint: NWEndpoint) {
    if myPeerId == nil {
      // First frame is the native handshake: {"$id":"<peerId>"}
      guard
        let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
        let id = obj["$id"] as? String
      else {
        if let completion = takeCompletion() { completion(.failure(LanError("Bad handshake from host"))) }
        teardown()
        return
      }
      myPeerId = id
      startUdp(peerId: id, tcpEndpoint: endpoint)
      takeCompletion()?(.success(id))
      return
    }
    emit("onReliable", ["peerId": LanClient.hostPeerId, "data": text])
  }

  /// The UDP flow targets the host's `_bombparty._udp` Bonjour service (same name as the TCP one).
  private func startUdp(peerId: String, tcpEndpoint: NWEndpoint) {
    guard case let .service(name, _, domain, interface) = tcpEndpoint else {
      emit("onError", ["message": "Unsupported endpoint for UDP"])
      return
    }
    let endpoint = NWEndpoint.service(name: name, type: LanConst.udpType, domain: domain, interface: interface)
    let flow = NWConnection(to: endpoint, using: .udp)
    udp = flow
    flow.stateUpdateHandler = { [weak self, weak flow] state in
      guard let self = self, let flow = flow else { return }
      switch state {
      case .ready:
        self.udpReady = true
        self.receiveDatagrams(on: flow)
        // Hello binds this flow to our TCP peer id on the host. UDP is lossy, so repeat it.
        for delay in [0.0, 0.25, 0.75, 1.5] {
          self.queue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self = self, self.udpReady else { return }
            self.udp?.send(content: Data("H\(peerId)".utf8), completion: .contentProcessed { _ in })
          }
        }
      case .failed(let error):
        self.udpReady = false
        self.emit("onError", ["message": "UDP failed: \(error)"])
      default:
        break
      }
    }
    flow.start(queue: queue)
  }

  private func receiveDatagrams(on flow: NWConnection) {
    flow.receiveMessage { [weak self, weak flow] data, _, _, error in
      guard let self = self, let flow = flow, !self.closed else { return }
      if let data = data, let text = String(data: data, encoding: .utf8) {
        self.emit("onUnreliable", ["peerId": LanClient.hostPeerId, "data": text])
      }
      if error == nil { self.receiveDatagrams(on: flow) }
    }
  }

  private func teardown() {
    if closed { return }
    closed = true
    udpReady = false
    udp?.cancel()
    udp = nil
    tcp?.close()
    tcp = nil
  }
}
