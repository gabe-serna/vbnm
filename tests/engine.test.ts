import { describe, expect, it } from 'vitest';
import { makeEngine } from './helpers';

function started(config = {}) {
  const ctx = makeEngine(config);
  ctx.engine.addPlayer('a', 'Ann');
  ctx.engine.addPlayer('b', 'Bob');
  ctx.engine.addPlayer('c', 'Cy');
  expect(ctx.engine.start()).toBe(true);
  return ctx;
}

describe('lobby', () => {
  it('needs minPlayers to start', () => {
    const { engine } = makeEngine();
    engine.addPlayer('a', 'Ann');
    expect(engine.start()).toBe(false);
    engine.addPlayer('b', 'Bob');
    expect(engine.start()).toBe(true);
    expect(engine.getPhase()).toBe('playing');
  });

  it('rejects joins once playing', () => {
    const { engine } = started();
    expect(engine.addPlayer('z', 'Late')).toBe(false);
  });

  it('removing a player in the lobby removes them entirely', () => {
    const { engine } = makeEngine();
    engine.addPlayer('a', 'Ann');
    engine.removePlayer('a');
    expect(engine.snapshot().players).toHaveLength(0);
  });
});

describe('turns and submits', () => {
  it('gives the first turn to the first player with a prompt and a turnId', () => {
    const { engine } = started();
    const t = engine.snapshot().turn!;
    expect(t.playerId).toBe('a');
    expect(t.turnId).toBe(1);
    expect(t.prompt).toMatch(/^(ab|bl|le)$/);
    expect(t.remainingMs).toBe(10_000);
  });

  it('accepts a valid word, scores its length, and rotates the turn with a new turnId', () => {
    const { engine } = started();
    const t = engine.snapshot().turn!;
    const r = engine.submit('a', t.turnId, 'Table');
    expect(r).toEqual({ ok: true, word: 'table' });
    const s = engine.snapshot();
    expect(s.players.find((p) => p.id === 'a')!.score).toBe(5);
    expect(s.turn!.playerId).toBe('b');
    expect(s.turn!.turnId).toBe(t.turnId + 1);
    expect(s.lastEvent).toEqual({ type: 'accepted', playerId: 'a', word: 'table' });
  });

  it('rejects a stale turnId (e.g. a late submit after the bomb moved on)', () => {
    const { engine } = started();
    const t1 = engine.snapshot().turn!;
    engine.submit('a', t1.turnId, 'table');
    expect(engine.submit('b', t1.turnId, 'cable')).toEqual({ ok: false, reason: 'stale_turn' });
  });

  it('rejects a submit from the wrong player', () => {
    const { engine } = started();
    const t = engine.snapshot().turn!;
    expect(engine.submit('b', t.turnId, 'table')).toEqual({ ok: false, reason: 'not_your_turn' });
  });

  it('rejects words missing the prompt, unknown words, short words and reuse', () => {
    const { engine } = started();
    const t = engine.snapshot().turn!;
    expect(engine.submit('a', t.turnId, 'x')).toEqual({ ok: false, reason: 'too_short' });
    expect(engine.submit('a', t.turnId, 'qqqqq')).toEqual({ ok: false, reason: 'missing_prompt' });
    expect(engine.submit('a', t.turnId, t.prompt + 'zzz')).toEqual({ ok: false, reason: 'not_a_word' });

    engine.submit('a', t.turnId, 'table');
    const t2 = engine.snapshot().turn!;
    expect(engine.submit('b', t2.turnId, 'table')).toEqual({ ok: false, reason: 'already_used' });
    // A rejected submit does not end the turn or cost a life.
    expect(engine.snapshot().turn!.turnId).toBe(t2.turnId);
    expect(engine.snapshot().players.find((p) => p.id === 'b')!.lives).toBe(3);
  });

  it('does not repeat a prompt back-to-back', () => {
    const { engine } = started();
    const words = ['table', 'cable', 'stable', 'fable', 'sable'];
    let prev = engine.snapshot().turn!;
    for (const w of words) {
      engine.submit(prev.playerId, prev.turnId, w);
      const cur = engine.snapshot().turn!;
      expect(cur.prompt).not.toBe(prev.prompt);
      prev = cur;
    }
  });
});

describe('bomb timer (host-owned)', () => {
  it('explodes after turnMs: -1 life, turn passes on with a new turnId', () => {
    const { engine, clock } = started();
    const t = engine.snapshot().turn!;
    clock.advance(9_999);
    expect(engine.snapshot().turn!.turnId).toBe(t.turnId);
    expect(engine.snapshot().turn!.remainingMs).toBe(1);
    clock.advance(1);
    const s = engine.snapshot();
    expect(s.players.find((p) => p.id === 'a')!.lives).toBe(2);
    expect(s.turn!.playerId).toBe('b');
    expect(s.turn!.turnId).toBe(t.turnId + 1);
    expect(s.lastEvent).toEqual({ type: 'timeout', playerId: 'a' });
  });

  it('a submit arriving after the explosion is stale', () => {
    const { engine, clock } = started();
    const t = engine.snapshot().turn!;
    clock.advance(10_000);
    expect(engine.submit('a', t.turnId, 'table')).toEqual({ ok: false, reason: 'stale_turn' });
  });

  it('rejects an expired submit even if the timer callback has not run', () => {
    const { engine, clock } = started();
    const turn = engine.snapshot().turn!;
    clock.now = () => 10_000;
    expect(engine.submit('a', turn.turnId, 'table')).toEqual({ ok: false, reason: 'stale_turn' });
    expect(engine.snapshot().players.find((p) => p.id === 'a')?.lives).toBe(2);
    expect(clock.pending()).toBe(1); // only the new turn's timer
  });

  it('a successful submit cancels the old bomb (no double explosion)', () => {
    const { engine, clock } = started();
    const t = engine.snapshot().turn!;
    clock.advance(5_000);
    engine.submit('a', t.turnId, 'table');
    clock.advance(5_000); // old fuse would fire here
    expect(engine.snapshot().players.find((p) => p.id === 'b')!.lives).toBe(3);
    expect(engine.snapshot().turn!.remainingMs).toBe(5_000);
  });

  it('eliminates at 0 lives and skips eliminated players', () => {
    const { engine, clock } = started({ startingLives: 1 });
    clock.advance(10_000); // a out
    let s = engine.snapshot();
    expect(s.players.find((p) => p.id === 'a')!.lives).toBe(0);
    expect(s.turn!.playerId).toBe('b');
    clock.advance(10_000); // b out -> only c left
    s = engine.snapshot();
    expect(s.phase).toBe('over');
    expect(s.winnerId).toBe('c');
    expect(s.turn).toBeNull();
    expect(clock.pending()).toBe(0); // no dangling timers
  });
});

describe('disconnects', () => {
  it('disconnect of the bomb holder passes the turn on immediately', () => {
    const { engine } = started();
    const t = engine.snapshot().turn!;
    engine.removePlayer('a');
    const s = engine.snapshot();
    expect(s.turn!.playerId).toBe('b');
    expect(s.turn!.turnId).toBe(t.turnId + 1);
    expect(s.players.find((p) => p.id === 'a')!.connected).toBe(false);
  });

  it('disconnect of a waiting player does not disturb the current turn', () => {
    const { engine } = started();
    const t = engine.snapshot().turn!;
    engine.removePlayer('c');
    expect(engine.snapshot().turn!.turnId).toBe(t.turnId);
  });

  it('leaves a winner when everyone else drops', () => {
    const { engine } = started();
    engine.removePlayer('a');
    engine.removePlayer('b');
    const s = engine.snapshot();
    expect(s.phase).toBe('over');
    expect(s.winnerId).toBe('c');
  });
});

describe('rematch', () => {
  it('does not carry disconnected players from the results screen to the lobby', () => {
    const { engine, clock } = started({ startingLives: 1 });
    clock.advance(20_000);
    engine.removePlayer('a');
    engine.reset();
    expect(engine.snapshot().players.map((p) => p.id)).toEqual(['b', 'c']);
  });

  it('reset returns to the lobby with fresh lives and scores', () => {
    const { engine, clock } = started({ startingLives: 1 });
    clock.advance(20_000);
    expect(engine.getPhase()).toBe('over');
    engine.reset();
    const s = engine.snapshot();
    expect(s.phase).toBe('lobby');
    expect(s.players.every((p) => p.lives === 1 && p.score === 0)).toBe(true);
    expect(engine.start()).toBe(true);
  });
});

describe('isActiveTurn', () => {
  it('is true only for the holder and the current turnId', () => {
    const { engine } = started();
    const t = engine.snapshot().turn!;
    expect(engine.isActiveTurn('a', t.turnId)).toBe(true);
    expect(engine.isActiveTurn('b', t.turnId)).toBe(false);
    expect(engine.isActiveTurn('a', t.turnId + 1)).toBe(false);
  });
});
