import { NativeModule, requireNativeModule } from 'expo';

import type { LanTransportEvents } from './LanTransport.types';

declare class LanTransportModule extends NativeModule<LanTransportEvents> {
  /** Starts the UDP and TCP listeners and advertises both over Bonjour. */
  startHosting(displayName: string): Promise<void>;
  stopHosting(): Promise<void>;
  startBrowsing(): void;
  stopBrowsing(): void;
  /** Resolves with the peer id the host assigned to this client. */
  connect(hostId: string): Promise<string>;
  disconnect(): void;
  /** `peerId` is ignored on a client (it always talks to the host). */
  sendReliable(peerId: string, data: string): void;
  sendUnreliable(peerId: string, data: string): void;
}

// Throws on platforms/builds without the native module (Android, Expo Go, web).
export default requireNativeModule<LanTransportModule>('LanTransport');
