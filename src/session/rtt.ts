export interface RttSummary {
  last: number | null;
  avg: number | null;
  min: number | null;
  max: number | null;
  samples: number;
  /** Pings sent that have not been answered (rough loss indicator, mostly useful for UDP). */
  lost: number;
}

export const EMPTY_RTT: RttSummary = { last: null, avg: null, min: null, max: null, samples: 0, lost: 0 };

/** Rolling window of round-trip samples. */
export class RttTracker {
  private samples: number[] = [];
  private sent = 0;
  private received = 0;

  constructor(private readonly window = 20) {}

  noteSent(): void {
    this.sent += 1;
  }

  addSample(ms: number): void {
    this.received += 1;
    this.samples.push(Math.max(0, ms));
    if (this.samples.length > this.window) this.samples.shift();
  }

  summary(): RttSummary {
    const s = this.samples;
    if (s.length === 0) return { ...EMPTY_RTT, lost: Math.max(0, this.sent - this.received) };
    const sum = s.reduce((a, b) => a + b, 0);
    return {
      last: s[s.length - 1]!,
      avg: sum / s.length,
      min: Math.min(...s),
      max: Math.max(...s),
      samples: s.length,
      // The most recent ping may still be in flight, so don't count it as lost.
      lost: Math.max(0, this.sent - this.received - 1),
    };
  }
}
