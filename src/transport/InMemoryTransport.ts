import {
  HOST_PEER_ID,
  type HostInfo,
  type PeerId,
  type Transport,
  type TransportListener,
} from './Transport';

export interface InMemoryNetworkOptions {
  /** One-way latency for every delivery. Default 0 (still asynchronous). */
  latencyMs?: number;
  /** Extra random one-way delay (0..jitter) applied to UDP only, so it can reorder. */
  udpJitterMs?: number;
  /** Probability (0..1) that an unreliable message is dropped. */
  udpLoss?: number;
  /** Probability (0..1) that an unreliable message is delivered twice. */
  udpDuplicate?: number;
  rng?: () => number;
  /** Injectable scheduler (defaults to setTimeout). Tests pass a fake-clock one. */
  schedule?: (fn: () => void, delayMs: number) => void;
}

/**
 * A fake LAN. Create one network, then `createTransport()` for the host and for each
 * (fake or real) client. Reliable delivery is FIFO per sender->receiver; unreliable
 * delivery can be lossy / duplicated / reordered via the options.
 */
export class InMemoryNetwork {
  private readonly opts: Required<Omit<InMemoryNetworkOptions, 'schedule'>> & {
    schedule: (fn: () => void, delayMs: number) => void;
  };
  private host: InMemoryTransport | null = null;
  private hostName = '';
  private readonly clients = new Map<PeerId, InMemoryTransport>();
  private readonly discoverers = new Set<InMemoryTransport>();
  private nextId = 1;

  constructor(options: InMemoryNetworkOptions = {}) {
    this.opts = {
      latencyMs: options.latencyMs ?? 0,
      udpJitterMs: options.udpJitterMs ?? 0,
      udpLoss: options.udpLoss ?? 0,
      udpDuplicate: options.udpDuplicate ?? 0,
      rng: options.rng ?? Math.random,
      schedule: options.schedule ?? ((fn, ms) => void setTimeout(fn, ms)),
    };
  }

  createTransport(): InMemoryTransport {
    return new InMemoryTransport(this);
  }

  // ---- called by transports ----

  /** @internal */
  _registerHost(t: InMemoryTransport, name: string): void {
    if (this.host && this.host !== t) throw new Error('A host is already running on this network');
    this.host = t;
    this.hostName = name;
    this.publishHosts();
  }

  /** @internal */
  _unregisterHost(t: InMemoryTransport): void {
    if (this.host !== t) return;
    for (const [id, c] of [...this.clients]) {
      this.clients.delete(id);
      c._emit('onPeerDisconnected', HOST_PEER_ID);
    }
    this.host = null;
    this.publishHosts();
  }

  /** @internal */
  _addDiscoverer(t: InMemoryTransport): void {
    this.discoverers.add(t);
    t._emit('onHostsChanged', this.currentHosts());
  }

  /** @internal */
  _removeDiscoverer(t: InMemoryTransport): void {
    this.discoverers.delete(t);
  }

  /** @internal */
  _connect(client: InMemoryTransport, host: HostInfo): PeerId {
    if (!this.host || host.id !== HOST_PEER_ID) throw new Error(`No such host: ${host.id}`);
    const peerId = `peer-${this.nextId++}`;
    this.clients.set(peerId, client);
    this.host._emit('onPeerConnected', peerId);
    return peerId;
  }

  /** @internal */
  _disconnect(clientId: PeerId): void {
    if (!this.clients.delete(clientId)) return;
    this.host?._emit('onPeerDisconnected', clientId);
  }

  /** @internal */
  _send(fromId: PeerId, toId: PeerId, data: string, reliable: boolean): void {
    const peer = (id: PeerId) => id === HOST_PEER_ID ? this.host : this.clients.get(id);
    const sender = peer(fromId);
    const target = peer(toId);
    if (!sender || !target) return;
    const o = this.opts;
    // Reliable links use one fixed latency, so equal-delay timers (FIFO in the scheduler)
    // keep them ordered. Only UDP gets jitter, loss and duplication.
    const deliver = (delay: number) =>
      o.schedule(() => {
        if (peer(fromId) === sender && peer(toId) === target) {
          target._emit(reliable ? 'onReliable' : 'onUnreliable', fromId, data);
        }
      }, delay);

    if (reliable) return deliver(o.latencyMs);
    if (o.rng() < o.udpLoss) return;
    deliver(o.latencyMs + o.rng() * o.udpJitterMs);
    if (o.rng() < o.udpDuplicate) deliver(o.latencyMs + o.rng() * o.udpJitterMs);
  }

  private currentHosts(): HostInfo[] {
    return this.host ? [{ id: HOST_PEER_ID, name: this.hostName }] : [];
  }

  private publishHosts(): void {
    const hosts = this.currentHosts();
    for (const d of this.discoverers) d._emit('onHostsChanged', hosts);
  }
}

export class InMemoryTransport implements Transport {
  readonly kind = 'in-memory';
  private listeners = new Set<Partial<TransportListener>>();
  private localId: PeerId | null = null;
  private hosting = false;
  private closed = false;

  constructor(private readonly net: InMemoryNetwork) {}

  async startHosting(displayName: string): Promise<void> {
    this.net._registerHost(this, displayName);
    this.hosting = true;
    this.localId = HOST_PEER_ID;
  }

  async stopHosting(): Promise<void> {
    if (!this.hosting) return;
    this.hosting = false;
    this.localId = null;
    this.net._unregisterHost(this);
  }

  startDiscovery(): void {
    this.net._addDiscoverer(this);
  }

  stopDiscovery(): void {
    this.net._removeDiscoverer(this);
  }

  async connect(host: HostInfo): Promise<PeerId> {
    this.localId = this.net._connect(this, host);
    return this.localId;
  }

  disconnect(): void {
    if (this.localId && !this.hosting) this.net._disconnect(this.localId);
    if (!this.hosting) this.localId = null;
  }

  sendReliable(to: PeerId, data: string): void {
    if (this.closed || !this.localId) return;
    this.net._send(this.localId, to, data, true);
  }

  sendUnreliable(to: PeerId, data: string): void {
    if (this.closed || !this.localId) return;
    this.net._send(this.localId, to, data, false);
  }

  subscribe(listener: Partial<TransportListener>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    await this.stopHosting();
    this.stopDiscovery();
    this.disconnect();
    this.closed = true;
    this.listeners.clear();
  }

  /** @internal */
  _emit<K extends keyof TransportListener>(name: K, ...args: Parameters<TransportListener[K]>): void {
    for (const l of [...this.listeners]) {
      const fn = l[name] as ((...a: Parameters<TransportListener[K]>) => void) | undefined;
      fn?.(...args);
    }
  }
}
