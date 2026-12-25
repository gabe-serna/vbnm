import Foundation
import Network

typealias EventEmitter = (_ name: String, _ payload: [String: Any?]) -> Void

struct LanError: Error, CustomStringConvertible {
  let description: String
  init(_ description: String) { self.description = description }
}

/// Host side: one TCP listener + one UDP listener, both advertised over Bonjour under the same
/// service name. All state is touched only on `queue`.
final class LanHost {
  private let queue: DispatchQueue
  private let emit: EventEmitter

  private var tcpListener: NWListener?
  private var udpListener: NWListener?
  private var peers: [String: FramedConnection] = [:]
  private var announced = Set<String>()
  /// peerId -> UDP flow that peer registered with a "H<peerId>" hello datagram.
  private var udpFlows: [String: NWConnection] = [:]
  private var flowOwner: [ObjectIdentifier: String] = [:]
  private var pendingFlows: [ObjectIdentifier: NWConnection] = [:]
  private var stopped = false

  init(queue: DispatchQueue, emit: @escaping EventEmitter) {
    self.queue = queue
    self.emit = emit
  }

  /// UDP listener first (so it is ready), then TCP, then report success.
  func start(displayName: String, completion: @escaping (Error?) -> Void) {
    let serviceName = "WordBomb-\(UUID().uuidString)"
    var completed = false
    let finish: (Error?) -> Void = { [weak self] error in
      if completed { return }
      completed = true
      if error != nil { self?.stop() }
      completion(error)
    }
    queue.asyncAfter(deadline: .now() + 15) {
      finish(LanError("Hosting timed out. Check Wi-Fi and Local Network permission."))
    }

    do {
      let udp = try NWListener(using: .udp)
      udp.service = NWListener.Service(name: serviceName, type: LanConst.udpType)
      udp.newConnectionHandler = { [weak self] flow in self?.acceptUdpFlow(flow) }
      udp.stateUpdateHandler = { [weak self] state in
        guard let self = self else { return }
        switch state {
        case .ready:
          self.startTcp(displayName: displayName, serviceName: serviceName, finish: finish)
        case .failed(let error):
          finish(error)
        default:
          break
        }
      }
      udpListener = udp
      udp.start(queue: queue)
    } catch {
      finish(error)
    }
  }

  private func startTcp(displayName: String, serviceName: String, finish: @escaping (Error?) -> Void) {
    if tcpListener != nil { return }
    do {
      let tcp = try NWListener(using: FramedConnection.tcpParameters())
      let txt: NWTXTRecord = NWTXTRecord(["name": displayName])
      tcp.service = NWListener.Service(name: serviceName, type: LanConst.tcpType, txtRecord: txt)
      tcp.newConnectionHandler = { [weak self] conn in self?.acceptTcp(conn) }
      tcp.stateUpdateHandler = { state in
        switch state {
        case .ready: finish(nil)
        case .failed(let error): finish(error)
        default: break
        }
      }
      tcpListener = tcp
      tcp.start(queue: queue)
    } catch {
      finish(error)
    }
  }

  func stop() {
    stopped = true
    tcpListener?.cancel()
    udpListener?.cancel()
    tcpListener = nil
    udpListener = nil
    for p in Array(peers.values) { p.close() }
    for f in pendingFlows.values { f.cancel() }
    pendingFlows.removeAll()
    for (_, f) in udpFlows { f.cancel() }
    peers.removeAll()
    udpFlows.removeAll()
    flowOwner.removeAll()
    announced.removeAll()
  }

  func sendReliable(to peerId: String, _ text: String) {
    peers[peerId]?.send(text)
  }

  func sendUnreliable(to peerId: String, _ text: String) {
    udpFlows[peerId]?.send(content: Data(text.utf8), completion: .contentProcessed { _ in })
  }

  // MARK: TCP

  private func acceptTcp(_ conn: NWConnection) {
    if stopped { conn.cancel(); return }
    let peerId = UUID().uuidString.lowercased()
    let framed = FramedConnection(conn, queue: queue)
    peers[peerId] = framed

    framed.onReady = { [weak self, weak framed] in
      guard let self = self, let framed = framed else { return }
      // Native handshake: tell the client which id the host knows it by (needed to bind UDP).
      framed.send("{\"$id\":\"\(peerId)\"}")
      self.announced.insert(peerId)
      self.emit("onPeerConnected", ["peerId": peerId])
    }
    framed.onFrame = { [weak self] text in
      self?.emit("onReliable", ["peerId": peerId, "data": text])
    }
    framed.onClosed = { [weak self] _ in
      guard let self = self else { return }
      self.peers[peerId] = nil
      if let flow = self.udpFlows.removeValue(forKey: peerId) {
        self.flowOwner[ObjectIdentifier(flow)] = nil
        flow.cancel()
      }
      if self.announced.remove(peerId) != nil {
        self.emit("onPeerDisconnected", ["peerId": peerId])
      }
    }
    framed.start()
  }

  // MARK: UDP

  private func acceptUdpFlow(_ flow: NWConnection) {
    if stopped || pendingFlows.count >= 32 { flow.cancel(); return }
    let key = ObjectIdentifier(flow)
    pendingFlows[key] = flow
    queue.asyncAfter(deadline: .now() + 5) { [weak self, weak flow] in
      guard let self = self, let flow = flow, self.pendingFlows[key] === flow else { return }
      self.pendingFlows[key] = nil
      flow.cancel()
    }
    flow.stateUpdateHandler = { [weak self, weak flow] state in
      guard let self = self, let flow = flow else { return }
      switch state {
      case .failed, .cancelled:
        self.pendingFlows[key] = nil
        if let id = self.flowOwner.removeValue(forKey: ObjectIdentifier(flow)) {
          if self.udpFlows[id] === flow { self.udpFlows[id] = nil }
        }
      default:
        break
      }
    }
    flow.start(queue: queue)
    receiveDatagrams(on: flow)
  }

  private func receiveDatagrams(on flow: NWConnection) {
    flow.receiveMessage { [weak self, weak flow] data, _, _, error in
      guard let self = self, let flow = flow, !self.stopped else { return }
      if let data = data, let text = String(data: data, encoding: .utf8) {
        self.handleDatagram(text, from: flow)
      }
      if error == nil { self.receiveDatagrams(on: flow) }
    }
  }

  private func handleDatagram(_ text: String, from flow: NWConnection) {
    if text.hasPrefix("H") {
      // Hello: "H<peerId>" binds this UDP flow to an already-connected TCP peer.
      let peerId = String(text.dropFirst())
      let key = ObjectIdentifier(flow)
      if announced.contains(peerId), pendingFlows[key] === flow, udpFlows[peerId] == nil {
        pendingFlows[key] = nil
        udpFlows[peerId] = flow
        flowOwner[key] = peerId
      }
      return
    }
    // Datagrams from flows that never said hello are dropped.
    guard let peerId = flowOwner[ObjectIdentifier(flow)] else { return }
    emit("onUnreliable", ["peerId": peerId, "data": text])
  }
}
