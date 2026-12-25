import type { GameEngine } from '../game/engine';
import { TypingTracker } from '../game/typing';
import { HOST_ID } from '../game/types';
import { type PeerId, type Transport } from '../transport/Transport';
import { decodeClientMsg, decodeUdp, encode, type HostMsg, type UdpPacket } from '../transport/wire';
import { type Clock } from '../util/clock';
import { Store } from '../util/store';
import { EMPTY_RTT } from './rtt';
import type { MatchSession, SessionView } from './types';

export interface HostSessionOptions {
  transport: Transport;
  engine: GameEngine;
  clock: Clock;
  hostName: string;
}

/**
 * Host: owns the engine (authoritative), relays typing, answers pings.
 * The host is also a player, with id HOST_ID.
 */
export class HostSession implements MatchSession {
  readonly store: Store<SessionView>;
  private readonly transport: Transport;
  private readonly engine: GameEngine;
  private readonly clock: Clock;
  private readonly hostName: string;
  private readonly joined = new Set<PeerId>();
  private readonly tracker = new TypingTracker();
  private typingSeq = 0;
  private typingSent = 0;
  private unsubs: Array<() => void> = [];

  constructor(opts: HostSessionOptions) {
    this.transport = opts.transport;
    this.engine = opts.engine;
    this.clock = opts.clock;
    this.hostName = opts.hostName;
    this.store = new Store<SessionView>({
      role: 'host',
      transportKind: opts.transport.kind,
      connection: 'idle',
      selfId: HOST_ID,
      snapshot: null,
      snapshotAt: 0,
      typing: null,
      lastResult: null,
      error: null,
      debug: {
        tcpRtt: EMPTY_RTT,
        typingSent: 0,
        typingAccepted: 0,
        typingDropped: 0,
        peers: 0,
      },
    });
  }

  async open(): Promise<void> {
    this.store.update((v) => ({ ...v, connection: 'connecting' }));
    this.unsubs.push(
      this.transport.subscribe({
        onReliable: (from, data) => this.onReliable(from, data),
        onUnreliable: (from, data) => this.onUnreliable(from, data),
        onPeerDisconnected: (peer) => this.onPeerGone(peer),
        onError: (message) => this.store.update((v) => ({ ...v, error: message })),
      }),
      this.engine.onChange(() => this.onEngineChange()),
    );
    this.engine.addPlayer(HOST_ID, this.hostName);
    try {
      await this.transport.startHosting(this.hostName);
    } catch (error) {
      for (const unsubscribe of this.unsubs.splice(0)) unsubscribe();
      this.engine.dispose();
      throw error;
    }
    this.store.update((v) => ({ ...v, connection: 'connected' }));
    this.publish();
  }

  // ---- MatchSession ----------------------------------------------------

  submit(word: string): void {
    const turn = this.engine.snapshot().turn;
    if (!turn || turn.playerId !== HOST_ID) return;
    const result = this.engine.submit(HOST_ID, turn.turnId, word);
    this.store.update((v) => ({
      ...v,
      lastResult: {
        turnId: turn.turnId,
        ok: result.ok,
        ...(result.ok ? { word: result.word } : { reason: result.reason }),
        at: this.clock.now(),
      },
    }));
  }

  sendTyping(text: string): void {
    const turn = this.engine.snapshot().turn;
    if (!turn || turn.playerId !== HOST_ID) return;
    this.typingSeq += 1;
    const packet: UdpPacket = {
      k: 'typing',
      turnId: turn.turnId,
      playerId: HOST_ID,
      seq: this.typingSeq,
      text: text.slice(0, 64),
    };
    this.relay(packet, null);
  }

  startMatch(): boolean {
    return this.engine.start();
  }

  playAgain(): void {
    this.engine.reset();
  }

  async close(): Promise<void> {
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.engine.dispose();
    await this.transport.close();
    this.store.update((v) => ({ ...v, connection: 'closed' }));
  }

  // ---- transport events -----------------------------------------------

  private onReliable(from: PeerId, data: string): void {
    const msg = decodeClientMsg(data);
    if (!msg) return;
    switch (msg.t) {
      case 'join': {
        if (this.engine.getPhase() !== 'lobby') {
          this.send(from, { t: 'error', reason: 'match_in_progress' });
          return;
        }
        this.joined.add(from);
        this.engine.addPlayer(from, msg.name);
        this.send(from, { t: 'welcome', playerId: from, snapshot: this.engine.snapshot() });
        return;
      }
      case 'submit': {
        if (!this.joined.has(from)) return;
        const r = this.engine.submit(from, msg.turnId, msg.word);
        this.send(from, {
          t: 'result',
          turnId: msg.turnId,
          ok: r.ok,
          ...(r.ok ? { word: r.word } : { reason: r.reason }),
        });
        return;
      }
      case 'ping':
        this.send(from, { t: 'pong', id: msg.id, t0: msg.t0 });
        return;
    }
  }

  private onUnreliable(from: PeerId, data: string): void {
    const p = decodeUdp(data);
    if (!p) return;
    if (!this.joined.has(from)) return;
    // Never trust the playerId in the packet: use the transport's sender ID, and only
    // accept typing from whoever holds the bomb right now.
    if (!this.engine.isActiveTurn(from, p.turnId)) return;
    const clean: UdpPacket = { k: 'typing', turnId: p.turnId, playerId: from, seq: p.seq, text: p.text };
    if (this.tracker.accept(clean)) {
      this.relay(clean, from);
      this.store.update((v) => ({ ...v, typing: this.tracker.textFor(v.snapshot?.turn?.turnId ?? null) }));
    }
    this.refreshDebug();
  }

  private onPeerGone(peer: PeerId): void {
    if (!this.joined.delete(peer)) return;
    this.engine.removePlayer(peer);
    this.refreshDebug();
  }

  // ---- helpers ---------------------------------------------------------

  private relay(packet: Extract<UdpPacket, { k: 'typing' }>, except: PeerId | null): void {
    const data = encode(packet);
    for (const peer of this.joined) {
      if (peer === except) continue;
      this.transport.sendUnreliable(peer, data);
      this.typingSent += 1;
    }
    this.refreshDebug();
  }

  private send(to: PeerId, msg: HostMsg): void {
    this.transport.sendReliable(to, encode(msg));
  }

  private onEngineChange(): void {
    const snapshot = this.engine.snapshot();
    const data = encode({ t: 'state', snapshot });
    for (const peer of this.joined) this.transport.sendReliable(peer, data);
    this.publish(snapshot);
  }

  private publish(snapshot = this.engine.snapshot()): void {
    this.store.update((v) => ({
      ...v,
      snapshot,
      snapshotAt: this.clock.now(),
      typing: this.tracker.textFor(snapshot.turn?.turnId ?? null),
    }));
    this.refreshDebug();
  }

  private refreshDebug(): void {
    this.store.update((v) => ({
      ...v,
      debug: {
        ...v.debug,
        typingSent: this.typingSent,
        typingAccepted: this.tracker.accepted,
        typingDropped: this.tracker.dropped,
        peers: this.joined.size,
      },
    }));
  }
}
