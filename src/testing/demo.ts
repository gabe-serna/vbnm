import { GameEngine } from '../game/engine';
import { PromptBank } from '../game/prompts';
import { HostSession } from '../session/HostSession';
import { HOST_PEER_ID } from '../transport/Transport';
import { InMemoryNetwork, type InMemoryNetworkOptions } from '../transport/InMemoryTransport';
import { systemClock, type Clock, type Rng } from '../util/clock';
import { FakePlayer, type FakePlayerOptions } from './FakePlayer';
import type { GameConfig } from '../game/types';

export interface DemoOptions {
  words: ReadonlySet<string>;
  prompts: PromptBank;
  hostName: string;
  fakePlayerNames: string[];
  rng?: Rng;
  clock?: Clock;
  config?: Partial<GameConfig>;
  network?: InMemoryNetworkOptions;
  fake?: Partial<FakePlayerOptions>;
}

export interface Demo {
  host: HostSession;
  bots: FakePlayer[];
  close(): Promise<void>;
}

/**
 * An all-in-memory match: a real HostSession + GameEngine with N FakePlayers joined over
 * the InMemoryTransport. Runs anywhere (including tests and the "Offline demo" button).
 */
export async function createDemo(o: DemoOptions): Promise<Demo> {
  const rng = o.rng ?? Math.random;
  const clock = o.clock ?? systemClock;
  const net = new InMemoryNetwork({ latencyMs: 15, udpJitterMs: 10, udpLoss: 0.05, ...o.network });

  const engine = new GameEngine({
    words: o.words,
    prompts: o.prompts,
    clock,
    rng,
    ...(o.config ? { config: o.config } : {}),
  });
  const host = new HostSession({ transport: net.createTransport(), engine, clock, hostName: o.hostName });
  await host.open();

  const bots: FakePlayer[] = [];
  for (const name of o.fakePlayerNames) {
    const bot = new FakePlayer({
      name,
      transport: net.createTransport(),
      clock,
      rng,
      words: o.words,
      ...o.fake,
    });
    await bot.join({ id: HOST_PEER_ID, name: o.hostName });
    bots.push(bot);
  }

  return {
    host,
    bots,
    async close() {
      for (const b of bots) await b.leave();
      await host.close();
    },
  };
}
