import { describe, expect, it } from 'vitest';
import { RttTracker } from '../src/session/rtt';

describe('RttTracker', () => {
  it('reports last/avg/min/max over a rolling window', () => {
    const r = new RttTracker(3);
    [10, 20, 30, 40].forEach((n) => r.addSample(n));
    const s = r.summary();
    expect(s).toMatchObject({ last: 40, min: 20, max: 40, samples: 3 });
    expect(s.avg).toBeCloseTo(30);
  });

  it('is empty before any sample', () => {
    expect(new RttTracker().summary()).toMatchObject({ last: null, avg: null, samples: 0 });
  });

  it('estimates lost pings, ignoring the one still in flight', () => {
    const r = new RttTracker();
    for (let i = 0; i < 5; i++) r.noteSent();
    r.addSample(12);
    r.addSample(15);
    expect(r.summary().lost).toBe(2); // 5 sent - 2 answered - 1 in flight
  });

  it('clamps negative samples', () => {
    const r = new RttTracker();
    r.addSample(-5);
    expect(r.summary().last).toBe(0);
  });
});
