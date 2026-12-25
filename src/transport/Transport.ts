/**
 * Transport abstraction. Star topology: one host, many clients; clients only talk to the host.
 *
 * Contract (every implementation must honour it):
 *  - Payloads are opaque UTF-8 strings. Encoding/validation lives in `wire.ts`, not here.
 *  - `sendReliable` is ordered + reliable per peer (TCP semantics). `sendUnreliable` may
 *    drop, duplicate or reorder (UDP semantics). Neither throws if the peer is gone.
 *  - On a CLIENT the only remote peer is `HOST_PEER_ID`. On the HOST, remote peers are the
 *    ids reported through `onPeerConnected` (assigned by the transport).
 *  - The host's own id is `HOST_PEER_ID` as well.
 *  - Game logic never lives in a transport.
 */
export type PeerId = string;

export const HOST_PEER_ID: PeerId = 'host';

export interface HostInfo {
  /** Stable, unique id used to connect (Bonjour service name for the native transport). */
  id: string;
  /** Human readable name shown in the lobby. */
  name: string;
}

export interface TransportListener {
  onHostsChanged(hosts: HostInfo[]): void;
  onPeerConnected(peer: PeerId): void;
  onPeerDisconnected(peer: PeerId): void;
  onReliable(from: PeerId, data: string): void;
  onUnreliable(from: PeerId, data: string): void;
  onError(message: string): void;
}

export interface Transport {
  /** Short identifier, e.g. "native-lan" or "in-memory". Shown in the debug overlay. */
  readonly kind: string;

  // --- host side ---
  startHosting(displayName: string): Promise<void>;
  stopHosting(): Promise<void>;

  // --- client side ---
  startDiscovery(): void;
  stopDiscovery(): void;
  /** Connects to a discovered host. Resolves with the peer id this client is known by. */
  connect(host: HostInfo): Promise<PeerId>;
  disconnect(): void;

  // --- both ---
  sendReliable(to: PeerId, data: string): void;
  sendUnreliable(to: PeerId, data: string): void;
  subscribe(listener: Partial<TransportListener>): () => void;
  /** Tear everything down (listeners, sockets, discovery). */
  close(): Promise<void>;
}
