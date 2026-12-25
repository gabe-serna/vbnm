import { describe, expect, it } from 'vitest';
import { TypingTracker } from '../src/game/typing';

const pkt = (turnId: number, seq: number, text: string, playerId = 'a') => ({ turnId, playerId, seq, text });

describe('TypingTracker', () => {
  it('accepts increasing sequence numbers', () => {
    const t = new TypingTracker();
    expect(t.accept(pkt(1, 1, 'a'))).toBe(true);
    expect(t.accept(pkt(1, 2, 'ab'))).toBe(true);
    expect(t.textFor(1)?.text).toBe('ab');
  });

  it('drops reordered (older seq) and duplicate packets', () => {
    const t = new TypingTracker();
    t.accept(pkt(1, 3, 'abc'));
    expect(t.accept(pkt(1, 2, 'ab'))).toBe(false);
    expect(t.accept(pkt(1, 3, 'abc'))).toBe(false);
    expect(t.textFor(1)?.text).toBe('abc');
    expect(t.dropped).toBe(2);
    expect(t.accepted).toBe(1);
  });

  it('drops packets from an older turn, even with a higher seq', () => {
    const t = new TypingTracker();
    t.accept(pkt(2, 1, 'x', 'b'));
    expect(t.accept(pkt(1, 99, 'late', 'a'))).toBe(false);
    expect(t.textFor(2)?.playerId).toBe('b');
  });

  it('a new turn resets the sequence space', () => {
    const t = new TypingTracker();
    t.accept(pkt(1, 50, 'old'));
    expect(t.accept(pkt(2, 1, 'new', 'b'))).toBe(true);
    expect(t.textFor(2)?.text).toBe('new');
  });

  it('only shows text for the turn currently on screen', () => {
    const t = new TypingTracker();
    t.accept(pkt(1, 1, 'abc'));
    expect(t.textFor(2)).toBeNull();
    expect(t.textFor(null)).toBeNull();
  });

  it('holds a packet for a turn we have not seen yet (UDP beat TCP)', () => {
    const t = new TypingTracker();
    t.accept(pkt(5, 1, 'ta', 'b'));
    expect(t.textFor(4)).toBeNull();
    expect(t.textFor(5)?.text).toBe('ta');
  });

  it('ignores a different player on the same turn (spoof / bug)', () => {
    const t = new TypingTracker();
    t.accept(pkt(1, 1, 'real', 'a'));
    expect(t.accept(pkt(1, 9, 'fake', 'b'))).toBe(false);
    expect(t.textFor(1)?.text).toBe('real');
  });
});
