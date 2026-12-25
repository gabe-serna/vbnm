import ExpoModulesCore
import Network

internal final class LanTransportException: GenericException<String> {
  override var reason: String { param }
}

public class LanTransportModule: Module {
  /// Single serial queue: every Network.framework callback and every piece of mutable state lives here.
  private let queue = DispatchQueue(label: "lan-transport")

  private var host: LanHost?
  private var client: LanClient?
  private var browser: NWBrowser?
  private var endpoints: [String: NWEndpoint] = [:]

  public func definition() -> ModuleDefinition {
    Name("LanTransport")

    Events("onHostsChanged", "onPeerConnected", "onPeerDisconnected", "onReliable", "onUnreliable", "onError")

    AsyncFunction("startHosting") { (displayName: String, promise: Promise) in
      self.queue.async {
        self.host?.stop()
        let host = LanHost(queue: self.queue, emit: self.emitter())
        self.host = host
        host.start(displayName: displayName) { [weak self, weak host] error in
          if let error = error {
            if let host = host, self?.host === host { self?.host = nil }
            promise.reject(LanTransportException("Could not start hosting: \(error)"))
          } else {
            promise.resolve()
          }
        }
      }
    }

    AsyncFunction("stopHosting") { (promise: Promise) in
      self.queue.async {
        self.host?.stop()
        self.host = nil
        promise.resolve()
      }
    }

    Function("startBrowsing") {
      self.queue.async { self.beginBrowsing() }
    }

    Function("stopBrowsing") {
      self.queue.async { self.endBrowsing() }
    }

    AsyncFunction("connect") { (hostId: String, promise: Promise) in
      self.queue.async {
        guard let endpoint = self.endpoints[hostId] else {
          promise.reject(LanTransportException("Unknown host \(hostId); is discovery running?"))
          return
        }
        self.client?.disconnect()
        let client = LanClient(queue: self.queue, emit: self.emitter())
        self.client = client
        client.connect(to: endpoint) { result in
          switch result {
          case .success(let peerId): promise.resolve(peerId)
          case .failure(let error): promise.reject(LanTransportException("\(error)"))
          }
        }
      }
    }

    Function("disconnect") {
      self.queue.async {
        self.client?.disconnect()
        self.client = nil
      }
    }

    // Sends are synchronous from JS but only enqueue work on the serial queue, so ordering is preserved.
    Function("sendReliable") { (peerId: String, data: String) in
      self.queue.async {
        if let host = self.host { host.sendReliable(to: peerId, data) } else { self.client?.sendReliable(data) }
      }
    }

    Function("sendUnreliable") { (peerId: String, data: String) in
      self.queue.async {
        if let host = self.host { host.sendUnreliable(to: peerId, data) } else { self.client?.sendUnreliable(data) }
      }
    }

    OnDestroy {
      self.queue.async {
        self.endBrowsing()
        self.host?.stop()
        self.client?.disconnect()
        self.host = nil
        self.client = nil
      }
    }
  }

  private func emitter() -> EventEmitter {
    return { [weak self] name, payload in
      self?.sendEvent(name, payload)
    }
  }

  // MARK: Discovery (runs on `queue`)

  private func beginBrowsing() {
    endBrowsing()
    let browser = NWBrowser(for: .bonjourWithTXTRecord(type: LanConst.tcpType, domain: nil), using: .tcp)
    browser.stateUpdateHandler = { [weak self, weak browser] state in
      guard let self = self, let browser = browser, self.browser === browser else { return }
      switch state {
      case .failed(let error):
        self.sendEvent("onError", ["message": "Discovery failed: \(error)"])
      case .waiting(let error):
        // Typically "local network permission denied" (kDNSServiceErr_PolicyDenied).
        self.sendEvent("onError", ["message": "Discovery waiting: \(error). Check Settings > Word Bomb > Local Network."])
      default:
        break
      }
    }
    browser.browseResultsChangedHandler = { [weak self, weak browser] results, _ in
      guard let self = self, let browser = browser, self.browser === browser else { return }
      self.handleBrowseResults(results)
    }
    self.browser = browser
    browser.start(queue: queue)
  }

  private func endBrowsing() {
    browser?.cancel()
    browser = nil
    endpoints.removeAll()
  }

  private func handleBrowseResults(_ results: Set<NWBrowser.Result>) {
    var map: [String: NWEndpoint] = [:]
    var hosts: [[String: Any]] = []
    for result in results {
      guard case let .service(name, _, _, _) = result.endpoint else { continue }
      var display = name
      if case let .bonjour(txt) = result.metadata, let advertised = txt["name"] {
        display = advertised
      }
      guard map[name] == nil else { continue }
      map[name] = result.endpoint
      hosts.append(["id": name, "name": display])
    }
    hosts.sort { ($0["id"] as? String ?? "") < ($1["id"] as? String ?? "") }
    endpoints = map
    sendEvent("onHostsChanged", ["hosts": hosts])
  }
}
