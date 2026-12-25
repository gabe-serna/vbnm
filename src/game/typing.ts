import type { PlayerId } from './types';

/** UDP live-typing packet: always carries the FULL current string, never a delta. */
export interface TypingPacket {
  turnId: number;
  playerId: PlayerId;
  seq: number;
  text: string;
}

export interface TypingView {
  turnId: number;
  playerId: PlayerId;
  text: string;
}

/**
 * Drops stale / reordered / duplicated typing packets.
 * Because every packet is the full string, we only ever need the newest one.
 */
export class TypingTracker {
  private latest: (TypingView & { seq: number }) | null = null;
  accepted = 0;
  dropped = 0;

  /** Returns true if the packet was newer than everything seen and was kept. */
  accept(p: TypingPacket): boolean {
    const cur = this.latest;
    const fresher =
      !cur ||
      p.turnId > cur.turnId ||
      (p.turnId === cur.turnId && p.playerId === cur.playerId && p.seq > cur.seq);
    if (!fresher) {
      this.dropped += 1;
      return false;
    }
    this.latest = { turnId: p.turnId, playerId: p.playerId, seq: p.seq, text: p.text };
    this.accepted += 1;
    return true;
  }

  /** Typed text to display for the given turn, or null if nothing (valid) is known for it. */
  textFor(turnId: number | null): TypingView | null {
    const cur = this.latest;
    if (!cur || turnId === null || cur.turnId !== turnId) return null;
    return { turnId: cur.turnId, playerId: cur.playerId, text: cur.text };
  }

  reset(): void {
    this.latest = null;
  }
}
