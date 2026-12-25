import { describe, expect, it } from 'vitest';
import { PromptBank } from '../src/game/prompts';
import { FakeClock } from '../src/testing/FakeClock';
import { createDemo } from '../src/testing/demo';
import { seededRng } from '../src/util/clock';
import { loadRealWordList } from './helpers';

describe('offline demo: real host + fake players over the in-memory transport', () => {
  it('plays a full match to completion with a winner, using the real word list', async () => {
    const words = loadRealWordList();
    const prompts = new PromptBank(words);
    const clock = new FakeClock();
    const rng = seededRng(2024);
    const demo = await createDemo({
      words,
      prompts,
      hostName: 'You',
      fakePlayerNames: ['Ada', 'Bob', 'Cleo'],
      rng,
      clock,
      config: { turnMs: 4_000, startingLives: 2 },
      network: { schedule: clock.schedule, rng },
      fake: { stallRate: 0.35, mistakeRate: 0.1 },
    });
    clock.advance(100);
    expect(demo.host.store.getState().snapshot!.players).toHaveLength(4);

    expect(demo.host.startMatch()).toBe(true);
    // The human host never answers, so it eventually explodes out; bots play on.
    for (let i = 0; i < 2_000 && demo.host.store.getState().snapshot!.phase === 'playing'; i++) {
      clock.advance(500);
    }
    const snap = demo.host.store.getState().snapshot!;
    expect(snap.phase).toBe('over');
    expect(snap.winnerId).not.toBeNull();
    expect(snap.players.filter((p) => p.lives > 0)).toHaveLength(1);
    expect(snap.players.some((p) => p.score > 0)).toBe(true); // bots really answered
    for (const b of demo.bots) {
      expect(b.session.store.getState().snapshot!.phase).toBe('over');
    }
    await demo.close();
  });

  it('bots broadcast live typing that the host receives', async () => {
    const words = loadRealWordList();
    const clock = new FakeClock();
    const rng = seededRng(77);
    const demo = await createDemo({
      words,
      prompts: new PromptBank(words),
      hostName: 'You',
      fakePlayerNames: ['Ada', 'Bob'],
      rng,
      clock,
      config: { turnMs: 30_000 },
      network: { schedule: clock.schedule, rng, udpLoss: 0 },
      fake: { stallRate: 0, mistakeRate: 0, thinkMs: [100, 100] },
    });
    clock.advance(100); // let the bots' joins arrive
    expect(demo.host.startMatch()).toBe(true);
    clock.advance(20);
    let sawTyping = false;
    demo.host.store.subscribe(() => {
      if (demo.host.store.getState().typing) sawTyping = true;
    });
    clock.advance(30_100); // the host never answers: its bomb explodes and a bot is up
    clock.advance(3_000);
    expect(sawTyping).toBe(true);
    expect(demo.host.store.getState().debug.typingAccepted).toBeGreaterThan(0);
    await demo.close();
  });
});
