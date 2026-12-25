export interface NativeHost {
  id: string;
  name: string;
}

export type LanTransportEvents = {
  onHostsChanged(event: { hosts: NativeHost[] }): void;
  onPeerConnected(event: { peerId: string }): void;
  onPeerDisconnected(event: { peerId: string }): void;
  /** One complete length-prefixed TCP frame, decoded as UTF-8. */
  onReliable(event: { peerId: string; data: string }): void;
  /** One UDP datagram, decoded as UTF-8. */
  onUnreliable(event: { peerId: string; data: string }): void;
  onError(event: { message: string }): void;
};
