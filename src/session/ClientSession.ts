import { TypingTracker } from '../game/typing';
import { HOST_PEER_ID, type HostInfo, type Transport } from '../transport/Transport';
import { decodeHostMsg, decodeUdp, encode, type ClientMsg, type UdpPacket } from '../transport/wire';
import { type Clock, type TimerHandle } from '../util/clock';
import { Store } from '../util/store';
import { EMPTY_RTT, RttTracker } from './rtt';
import type { MatchSession, SessionView } from './types';

export interface ClientSessionOptions {
  transport: Transport;
  clock: Clock;
  playerName: string;
  pingIntervalMs?: number;
}

/** Client: mirrors the host's snapshots, sends submits (TCP) and typing (UDP) to the host. */
export class ClientSession implements MatchSession {
  readonly store: Store<SessionView>;
  private readonly transport: Transport;
  private readonly clock: Clock;
  private readonly playerName: string;
  private readonly pingIntervalMs: number;
  private readonly tracker = new TypingTracker();
  private readonly tcpRtt = new RttTracker();
  private pingTimer: TimerHandle | null = null;
  private pingId = 0;
  private typingSeq = 0;
  private typingSent = 0;
  private unsub: (() => void) | null = null;

  constructor(opts: ClientSessionOptions) {
    this.transport = opts.transport;
    this.clock = opts.clock;
    this.playerName = opts.playerName;
    this.pingIntervalMs = opts.pingIntervalMs ?? 1000;
    this.store = new Store<SessionView>({
      role: 'client',
      transportKind: opts.transport.kind,
      connection: 'idle',
      selfId: null,
      snapshot: null,
      snapshotAt: 0,
      typing: null,
      lastResult: null,
      error: null,
      debug: { tcpRtt: EMPTY_RTT, typingSent: 0, typingAccepted: 0, typingDropped: 0, peers: 1 },
    });
  }

  async join(host: HostInfo): Promise<void> {
    this.store.update((v) => ({ ...v, connection: 'connecting', error: null }));
    this.unsub = this.transport.subscribe({
      onReliable: (_from, data) => this.onReliable(data),
      onUnreliable: (_from, data) => this.onUnreliable(data),
      onPeerDisconnected: () => this.onDisconnected(),
      onError: (message) => this.store.update((v) => ({ ...v, error: message })),
    });
    try {
      const selfId = await this.transport.connect(host);
      this.store.update((v) => ({ ...v, selfId, connection: 'connected' }));
      this.sendTcp({ t: 'join', name: this.playerName });
      this.startPinging();
    } catch (e) {
      this.unsub?.();
      this.unsub = null;
      this.store.update((v) => ({
        ...v,
        connection: 'closed',
        error: e instanceof Error ? e.message : String(e),
      }));
      throw e;
    }
  }

  // ---- MatchSession ----------------------------------------------------

  submit(word: string): void {
    const v = this.store.getState();
    const turn = v.snapshot?.turn;
    if (!turn || turn.playerId !== v.selfId) return;
    this.sendTcp({ t: 'submit', turnId: turn.turnId, word });
  }

  sendTyping(text: string): void {
    const v = this.store.getState();
    const turn = v.snapshot?.turn;
    if (!turn || !v.selfId || turn.playerId !== v.selfId) return;
    this.typingSeq += 1;
    this.typingSent += 1;
    const packet: UdpPacket = {
      k: 'typing',
      turnId: turn.turnId,
      playerId: v.selfId,
      seq: this.typingSeq,
      text: text.slice(0, 64),
    };
    this.transport.sendUnreliable(HOST_PEER_ID, encode(packet));
    this.refreshDebug();
  }

  startMatch(): boolean {
    return false; // host only
  }

  playAgain(): void {
    // host only
  }

  async close(): Promise<void> {
    this.stopPinging();
    this.unsub?.();
    this.unsub = null;
    this.transport.disconnect();
    await this.transport.close();
    this.store.update((v) => ({ ...v, connection: 'closed' }));
  }

  // ---- transport events -----------------------------------------------

  private onReliable(data: string): void {
    const msg = decodeHostMsg(data);
    if (!msg) return;
    switch (msg.t) {
      case 'welcome':
        this.applySnapshot(msg.snapshot, msg.playerId);
        return;
      case 'state':
        this.applySnapshot(msg.snapshot);
        return;
      case 'result':
        this.store.update((v) => ({
          ...v,
          lastResult: {
            turnId: msg.turnId,
            ok: msg.ok,
            ...(msg.reason ? { reason: msg.reason } : {}),
            ...(msg.word ? { word: msg.word } : {}),
            at: this.clock.now(),
          },
        }));
        return;
      case 'pong':
        this.tcpRtt.addSample(this.clock.now() - msg.t0);
        this.refreshDebug();
        return;
      case 'error':
        this.store.update((v) => ({ ...v, error: msg.reason }));
        return;
    }
  }

  private onUnreliable(data: string): void {
    const p = decodeUdp(data);
    if (!p) return;
    const turn = this.store.getState().snapshot?.turn;
    if (turn && (p.turnId < turn.turnId || (p.turnId === turn.turnId && p.playerId !== turn.playerId))) return;
    this.tracker.accept(p);
    this.store.update((v) => ({ ...v, typing: this.tracker.textFor(v.snapshot?.turn?.turnId ?? null) }));
    this.refreshDebug();
  }

  private onDisconnected(): void {
    this.stopPinging();
    this.store.update((v) => ({ ...v, connection: 'closed', error: v.error ?? 'Disconnected from host' }));
  }

  private applySnapshot(snapshot: SessionView['snapshot'], selfId?: string): void {
    if (!snapshot) return;
    this.store.update((v) => ({
      ...v,
      selfId: selfId ?? v.selfId,
      snapshot,
      snapshotAt: this.clock.now(),
      typing: this.tracker.textFor(snapshot.turn?.turnId ?? null),
    }));
  }

  // ---- pings -------------------------------------------------------------

  private startPinging(): void {
    const tick = () => {
      this.pingId += 1;
      const t0 = this.clock.now();
      this.tcpRtt.noteSent();
      this.sendTcp({ t: 'ping', id: this.pingId, t0 });
      this.refreshDebug();
    };
    tick();
    this.pingTimer = this.clock.setInterval(tick, this.pingIntervalMs);
  }

  private stopPinging(): void {
    if (this.pingTimer !== null) this.clock.clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private sendTcp(msg: ClientMsg): void {
    this.transport.sendReliable(HOST_PEER_ID, encode(msg));
  }

  private refreshDebug(): void {
    this.store.update((v) => ({
      ...v,
      debug: {
        tcpRtt: this.tcpRtt.summary(),
        typingSent: this.typingSent,
        typingAccepted: this.tracker.accepted,
        typingDropped: this.tracker.dropped,
        peers: 1,
      },
    }));
  }
}
