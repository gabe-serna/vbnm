import type { Clock, TimerHandle } from '../util/clock';

interface Timer {
  id: number;
  at: number;
  fn: () => void;
  every: number | null;
}

/** Virtual time for tests. `advance(ms)` fires due timers in order, including ones they schedule. */
export class FakeClock implements Clock {
  private t = 0;
  private nextId = 1;
  private timers: Timer[] = [];

  now = (): number => this.t;

  setTimeout = (fn: () => void, ms: number): TimerHandle => this.add(fn, ms, null);
  setInterval = (fn: () => void, ms: number): TimerHandle => this.add(fn, ms, ms);
  clearTimeout = (h: TimerHandle): void => this.remove(h);
  clearInterval = (h: TimerHandle): void => this.remove(h);

  /** For InMemoryNetwork's `schedule` option. */
  schedule = (fn: () => void, ms: number): void => {
    this.add(fn, ms, null);
  };

  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const next = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.t = Math.max(this.t, next.at);
      if (next.every !== null) next.at += Math.max(1, next.every);
      else this.remove(next.id);
      next.fn();
    }
    this.t = end;
  }

  pending(): number {
    return this.timers.length;
  }

  private add(fn: () => void, ms: number, every: number | null): number {
    const id = this.nextId++;
    this.timers.push({ id, at: this.t + Math.max(0, ms), fn, every });
    return id;
  }

  private remove(h: unknown): void {
    this.timers = this.timers.filter((x) => x.id !== h);
  }
}
