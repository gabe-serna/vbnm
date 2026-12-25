import { describe, expect, it } from 'vitest';
import { GameEngine } from '../src/game/engine';
import { ClientSession } from '../src/session/ClientSession';
import { HostSession } from '../src/session/HostSession';
import { FakeClock } from '../src/testing/FakeClock';
import { InMemoryNetwork, type InMemoryTransport } from '../src/transport/InMemoryTransport';
import { HOST_PEER_ID } from '../src/transport/Transport';
import { encode } from '../src/transport/wire';
import { seededRng } from '../src/util/clock';
import { TINY_WORDS, tinyBank } from './helpers';

const HOST_INFO = { id: HOST_PEER_ID, name: 'Hosty' };

async function setup(netOpts: ConstructorParameters<typeof InMemoryNetwork>[0] = {}, clients = 2) {
  const clock = new FakeClock();
  const rng = seededRng(5);
  const net = new InMemoryNetwork({ latencyMs: 5, schedule: clock.schedule, rng, ...netOpts });
  const engine = new GameEngine({
    words: TINY_WORDS,
    prompts: tinyBank(),
    clock,
    rng,
    config: { turnMs: 10_000 },
  });
  const host = new HostSession({ transport: net.createTransport(), engine, clock, hostName: 'Hosty' });
  await host.open();

  const transports: InMemoryTransport[] = [];
  const sessions: ClientSession[] = [];
  for (let i = 0; i < clients; i++) {
    const transport = net.createTransport();
    const s = new ClientSession({ transport, clock, playerName: `C${i + 1}`, pingIntervalMs: 1000 });
    await s.join(HOST_INFO);
    transports.push(transport);
    sessions.push(s);
  }
  clock.advance(20);
  return { clock, net, engine, host, transports, sessions };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

/** Everyone in id order, so tests can address "the bomb holder" uniformly. */
function sessionById(ctx: Ctx, id: string) {
  if (id === 'host') return ctx.host;
  const s = ctx.sessions.find((x) => x.store.getState().selfId === id);
  if (!s) throw new Error(`no session for ${id}`);
  return s;
}

const holderId = (ctx: Ctx) => ctx.host.store.getState().snapshot!.turn!.playerId;

describe('joining', () => {
  it('clients get a welcome with the lobby, and the host sees them', async () => {
    const ctx = await setup();
    const names = ctx.host.store.getState().snapshot!.players.map((p) => p.name);
    expect(names).toEqual(['Hosty', 'C1', 'C2']);
    for (const c of ctx.sessions) {
      expect(c.store.getState().snapshot!.players).toHaveLength(3);
      expect(c.store.getState().connection).toBe('connected');
    }
  });

  it('refuses joins once the match is running', async () => {
    const ctx = await setup();
    ctx.host.startMatch();
    const late = new ClientSession({ transport: ctx.net.createTransport(), clock: ctx.clock, playerName: 'Late' });
    await late.join(HOST_INFO);
    ctx.clock.advance(20);
    expect(late.store.getState().error).toBe('match_in_progress');
    expect(ctx.host.store.getState().snapshot!.players).toHaveLength(3);
  });
});

describe('turns over the wire', () => {
  it('broadcasts the same turn (turnId, holder, prompt) to every client', async () => {
    const ctx = await setup();
    expect(ctx.host.startMatch()).toBe(true);
    ctx.clock.advance(20);
    const hostTurn = ctx.host.store.getState().snapshot!.turn!;
    for (const c of ctx.sessions) {
      const t = c.store.getState().snapshot!.turn!;
      expect(t.turnId).toBe(hostTurn.turnId);
      expect(t.playerId).toBe(hostTurn.playerId);
      expect(t.prompt).toBe(hostTurn.prompt);
    }
  });

  it('a client submit is judged by the host and the turn advances for everyone', async () => {
    const ctx = await setup();
    ctx.host.startMatch();
    ctx.clock.advance(20);
    // Rotate until a client holds the bomb (host is first).
    ctx.host.submit('table');
    ctx.clock.advance(20);
    const id = holderId(ctx);
    expect(id).not.toBe('host');
    const before = ctx.host.store.getState().snapshot!.turn!.turnId;
    sessionById(ctx, id).submit('cable');
    ctx.clock.advance(20);
    const after = ctx.host.store.getState().snapshot!;
    expect(after.turn!.turnId).toBe(before + 1);
    expect(after.players.find((p) => p.id === id)!.score).toBe(5);
    for (const c of ctx.sessions) expect(c.store.getState().snapshot!.turn!.turnId).toBe(before + 1);
    expect(sessionById(ctx, id).store.getState().lastResult).toMatchObject({ ok: true, word: 'cable' });
  });

  it('a client that is not on turn cannot submit (ignored locally)', async () => {
    const ctx = await setup();
    ctx.host.startMatch();
    ctx.clock.advance(20);
    const turnId = ctx.host.store.getState().snapshot!.turn!.turnId; // host holds it
    ctx.sessions[0]!.submit('table');
    ctx.clock.advance(20);
    expect(ctx.host.store.getState().snapshot!.turn!.turnId).toBe(turnId);
  });

  it('a forged submit for the wrong turn is rejected by the host', async () => {
    const ctx = await setup();
    ctx.host.startMatch();
    ctx.clock.advance(20);
    ctx.host.submit('table');
    ctx.clock.advance(20);
    const id = holderId(ctx);
    const idx = ctx.sessions.findIndex((s) => s.store.getState().selfId === id);
    const turn = ctx.host.store.getState().snapshot!.turn!;
    // stale turnId, sent raw
    ctx.transports[idx]!.sendReliable(HOST_PEER_ID, encode({ t: 'submit', turnId: turn.turnId - 1, word: 'cable' }));
    ctx.clock.advance(20);
    expect(sessionById(ctx, id).store.getState().lastResult).toMatchObject({ ok: false, reason: 'stale_turn' });
    expect(ctx.host.store.getState().snapshot!.turn!.turnId).toBe(turn.turnId);
  });

  it('the host-owned bomb explodes even if every client is silent', async () => {
    const ctx = await setup();
    ctx.host.startMatch();
    ctx.clock.advance(10_020);
    const snap = ctx.sessions[0]!.store.getState().snapshot!;
    expect(snap.lastEvent).toEqual({ type: 'timeout', playerId: 'host' });
    expect(snap.players.find((p) => p.id === 'host')!.lives).toBe(2);
  });
});

describe('live typing over UDP', () => {
  async function inMatchWithClientHolder() {
    const ctx = await setup();
    ctx.host.startMatch();
    ctx.clock.advance(20);
    ctx.host.submit('table'); // host plays first, then it's a client's turn
    ctx.clock.advance(20);
    const id = holderId(ctx);
    const idx = ctx.sessions.findIndex((s) => s.store.getState().selfId === id);
    return { ctx, id, idx, holder: ctx.sessions[idx]!, other: ctx.sessions[1 - idx]! };
  }

  it('relays the full string through the host to everyone else', async () => {
    const { ctx, holder, other } = await inMatchWithClientHolder();
    holder.sendTyping('t');
    holder.sendTyping('ta');
    holder.sendTyping('tab');
    ctx.clock.advance(20);
    expect(other.store.getState().typing?.text).toBe('tab');
    expect(ctx.host.store.getState().typing?.text).toBe('tab');
    expect(other.store.getState().typing?.playerId).toBe(holder.store.getState().selfId);
  });

  it('non-holders cannot type (ignored locally)', async () => {
    const { ctx, other } = await inMatchWithClientHolder();
    other.sendTyping('hax');
    ctx.clock.advance(20);
    expect(ctx.host.store.getState().typing).toBeNull();
    expect(other.store.getState().debug.typingSent).toBe(0);
  });

  it('host drops spoofed typing: wrong sender, wrong turn', async () => {
    const { ctx, id, idx } = await inMatchWithClientHolder();
    const otherIdx = 1 - idx;
    const turn = ctx.host.store.getState().snapshot!.turn!;
    // A non-holder claims to be the holder.
    ctx.transports[otherIdx]!.sendUnreliable(
      HOST_PEER_ID,
      encode({ k: 'typing', turnId: turn.turnId, playerId: id, seq: 1, text: 'spoof' }),
    );
    // The holder sends typing tagged with an old turn.
    ctx.transports[idx]!.sendUnreliable(
      HOST_PEER_ID,
      encode({ k: 'typing', turnId: turn.turnId - 1, playerId: id, seq: 1, text: 'old' }),
    );
    ctx.clock.advance(20);
    expect(ctx.host.store.getState().typing).toBeNull();
    expect(ctx.sessions[otherIdx]!.store.getState().typing).toBeNull();
  });

  it('receivers drop stale (reordered) packets: older seq never overwrites newer', async () => {
    const { ctx, holder, other, idx } = await inMatchWithClientHolder();
    holder.sendTyping('t');
    holder.sendTyping('ta');
    ctx.clock.advance(20);
    // A very late copy of seq 1 straggles in from the holder.
    const turn = ctx.host.store.getState().snapshot!.turn!;
    ctx.transports[idx]!.sendUnreliable(
      HOST_PEER_ID,
      encode({ k: 'typing', turnId: turn.turnId, playerId: holder.store.getState().selfId!, seq: 1, text: 't' }),
    );
    ctx.clock.advance(20);
    expect(other.store.getState().typing?.text).toBe('ta');
    expect(ctx.host.store.getState().debug.typingDropped).toBeGreaterThanOrEqual(1);
  });

  it('survives heavy UDP loss/reorder/duplication: final state is never stale', async () => {
    const ctx = await setup({ udpLoss: 0.3, udpJitterMs: 40, udpDuplicate: 0.3 });
    ctx.host.startMatch();
    ctx.clock.advance(50);
    ctx.host.submit('table');
    ctx.clock.advance(100);
    const id = holderId(ctx);
    const holder = sessionById(ctx, id) as ClientSession;
    const other = ctx.sessions.find((s) => s !== holder)!;
    const word = 'stable';
    const seen: string[] = [];
    other.store.subscribe(() => {
      const t = other.store.getState().typing?.text;
      if (t && seen[seen.length - 1] !== t) seen.push(t);
    });
    for (let i = 1; i <= word.length; i++) {
      holder.sendTyping(word.slice(0, i));
      ctx.clock.advance(15);
    }
    ctx.clock.advance(200);
    // Whatever arrived must have been strictly increasing in length: no regressions.
    const lens = seen.map((s) => s.length);
    expect(lens).toEqual([...lens].sort((a, b) => a - b));
  });

  it('typing for a finished turn is not shown on the next turn', async () => {
    const { ctx, holder, other } = await inMatchWithClientHolder();
    holder.sendTyping('ta');
    ctx.clock.advance(20);
    holder.submit('cable'); // ('table' was already used by the host)
    ctx.clock.advance(20);
    expect(other.store.getState().snapshot!.turn!.turnId).toBe(3);
    expect(other.store.getState().typing).toBeNull();
  });
});

describe('debug RTT', () => {
  it('measures TCP round-trip time (2x one-way latency)', async () => {
    const ctx = await setup({ latencyMs: 12 });
    ctx.clock.advance(1100);
    const d = ctx.sessions[0]!.store.getState().debug;
    expect(d.tcpRtt.last).toBe(24);
    expect(d.tcpRtt.samples).toBeGreaterThanOrEqual(1);
  });

  it('measures RTT even if all UDP typing traffic is lost', async () => {
    const ctx = await setup({ udpLoss: 1 });
    ctx.clock.advance(5_000);
    const d = ctx.sessions[0]!.store.getState().debug;
    expect(d.tcpRtt.samples).toBeGreaterThan(0);
  });
});

describe('disconnects', () => {
  it('a client leaving mid-turn passes the bomb on', async () => {
    const ctx = await setup();
    ctx.host.startMatch();
    ctx.clock.advance(20);
    ctx.host.submit('table');
    ctx.clock.advance(20);
    const id = holderId(ctx);
    const idx = ctx.sessions.findIndex((s) => s.store.getState().selfId === id);
    await ctx.sessions[idx]!.close();
    ctx.clock.advance(20);
    const snap = ctx.host.store.getState().snapshot!;
    expect(snap.players.find((p) => p.id === id)!.connected).toBe(false);
    expect(snap.turn!.playerId).not.toBe(id);
  });

  it('clients see the connection close when the host stops', async () => {
    const ctx = await setup();
    await ctx.host.close();
    ctx.clock.advance(20);
    expect(ctx.sessions[0]!.store.getState().connection).toBe('closed');
  });
});
