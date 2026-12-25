import type { EventSubscription } from 'expo-modules-core';

import lanTransportModule from '../../modules/lan-transport';

import {
  type HostInfo,
  type PeerId,
  type Transport,
  type TransportListener,
} from './Transport';

type NativeModuleType = NonNullable<typeof lanTransportModule>;

/** Transport backed by the local Swift module in an iOS development build. */
export class NativeTransport implements Transport {
  readonly kind = 'native-lan';
  private listeners = new Set<Partial<TransportListener>>();
  private subs: EventSubscription[] = [];
  private mod: NativeModuleType | null = null;

  static isAvailable(): boolean {
    return lanTransportModule !== null;
  }

  private native(): NativeModuleType {
    if (!this.mod) {
      if (!lanTransportModule) throw new Error('LAN play requires a Word Bomb iOS development build.');
      this.attach(lanTransportModule);
      this.mod = lanTransportModule;
    }
    return this.mod;
  }

  private attach(m: NativeModuleType): void {
    this.subs = [
      m.addListener('onHostsChanged', (e) => this.emit('onHostsChanged', e.hosts)),
      m.addListener('onPeerConnected', (e) => this.emit('onPeerConnected', e.peerId)),
      m.addListener('onPeerDisconnected', (e) => this.emit('onPeerDisconnected', e.peerId)),
      m.addListener('onReliable', (e) => this.emit('onReliable', e.peerId, e.data)),
      m.addListener('onUnreliable', (e) => this.emit('onUnreliable', e.peerId, e.data)),
      m.addListener('onError', (e) => this.emit('onError', e.message)),
    ];
  }

  async startHosting(displayName: string): Promise<void> {
    await this.native().startHosting(displayName);
  }

  async stopHosting(): Promise<void> {
    await this.native().stopHosting();
  }

  startDiscovery(): void {
    this.native().startBrowsing();
  }

  stopDiscovery(): void {
    this.native().stopBrowsing();
  }

  connect(host: HostInfo): Promise<PeerId> {
    return this.native().connect(host.id);
  }

  disconnect(): void {
    this.native().disconnect();
  }

  sendReliable(to: PeerId, data: string): void {
    this.native().sendReliable(to, data);
  }

  sendUnreliable(to: PeerId, data: string): void {
    this.native().sendUnreliable(to, data);
  }

  subscribe(listener: Partial<TransportListener>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    if (this.mod) {
      this.mod.stopBrowsing();
      this.mod.disconnect();
      await this.mod.stopHosting();
    }
    for (const s of this.subs) s.remove();
    this.subs = [];
    this.listeners.clear();
  }

  private emit<K extends keyof TransportListener>(name: K, ...args: Parameters<TransportListener[K]>): void {
    for (const l of [...this.listeners]) {
      const fn = l[name] as ((...a: Parameters<TransportListener[K]>) => void) | undefined;
      fn?.(...args);
    }
  }
}

