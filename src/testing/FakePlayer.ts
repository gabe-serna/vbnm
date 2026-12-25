import { ClientSession } from '../session/ClientSession';
import type { HostInfo, Transport } from '../transport/Transport';
import type { Clock, Rng, TimerHandle } from '../util/clock';

export interface FakePlayerOptions {
  name: string;
  transport: Transport;
  clock: Clock;
  rng: Rng;
  words: ReadonlySet<string>;
  /** Time to "think" before typing starts. */
  thinkMs?: [number, number];
  /** Delay between typed characters. */
  keystrokeMs?: [number, number];
  /** Probability of submitting a wrong word instead of a valid one. */
  mistakeRate?: number;
  /** Probability of never answering (lets the bomb explode). */
  stallRate?: number;
}

/** A scripted player that joins through any Transport and plays like a (bad) human. */
export class FakePlayer {
  readonly session: ClientSession;
  private readonly o: Required<Omit<FakePlayerOptions, 'transport' | 'clock' | 'rng' | 'words' | 'name'>> &
    Pick<FakePlayerOptions, 'transport' | 'clock' | 'rng' | 'words' | 'name'>;
  private lastTurnId = -1;
  private timers: TimerHandle[] = [];
  private readonly used = new Set<string>();
  private unsub: (() => void) | null = null;

  constructor(opts: FakePlayerOptions) {
    this.o = {
      thinkMs: [600, 1800],
      keystrokeMs: [70, 180],
      mistakeRate: 0.1,
      stallRate: 0.1,
      ...opts,
    };
    this.session = new ClientSession({
      transport: opts.transport,
      clock: opts.clock,
      playerName: opts.name,
      pingIntervalMs: 1000,
    });
  }

  async join(host: HostInfo): Promise<void> {
    await this.session.join(host);
    this.unsub = this.session.store.subscribe(() => this.onView());
  }

  async leave(): Promise<void> {
    this.unsub?.();
    for (const t of this.timers) this.o.clock.clearTimeout(t);
    this.timers = [];
    await this.session.close();
  }

  private between([lo, hi]: [number, number]): number {
    return lo + this.o.rng() * (hi - lo);
  }

  private onView(): void {
    const v = this.session.store.getState();
    const turn = v.snapshot?.turn;
    if (!turn || turn.playerId !== v.selfId || turn.turnId === this.lastTurnId) return;
    this.lastTurnId = turn.turnId;
    if (this.o.rng() < this.o.stallRate) return;

    let answer: string;
    if (this.o.rng() < this.o.mistakeRate) {
      answer = turn.prompt + 'qzx';
    } else {
      const candidates: string[] = [];
      for (const w of this.o.words) {
        if (w.includes(turn.prompt) && !this.used.has(w) && w.length <= 9) candidates.push(w);
        if (candidates.length >= 200) break;
      }
      if (candidates.length === 0) return;
      answer = candidates[Math.floor(this.o.rng() * candidates.length)]!;
      this.used.add(answer);
    }
    this.typeOut(turn.turnId, answer);
  }

  private typeOut(turnId: number, word: string): void {
    const { clock } = this.o;
    let at = this.between(this.o.thinkMs);
    for (let i = 1; i <= word.length; i++) {
      at += this.between(this.o.keystrokeMs);
      const partial = word.slice(0, i);
      this.timers.push(
        clock.setTimeout(() => {
          if (this.session.store.getState().snapshot?.turn?.turnId === turnId) this.session.sendTyping(partial);
        }, at),
      );
    }
    this.timers.push(
      clock.setTimeout(() => {
        if (this.session.store.getState().snapshot?.turn?.turnId === turnId) this.session.submit(word);
      }, at + 150),
    );
  }
}
