import { describe, expect, it } from 'vitest';
import { decodeClientMsg, decodeHostMsg, decodeUdp, encode, LIMITS } from '../src/transport/wire';

describe('decodeClientMsg (untrusted input)', () => {
  it('round-trips valid messages', () => {
    expect(decodeClientMsg(encode({ t: 'join', name: 'Ann' }))).toEqual({ t: 'join', name: 'Ann' });
    expect(decodeClientMsg(encode({ t: 'submit', turnId: 3, word: 'table' }))).toEqual({
      t: 'submit',
      turnId: 3,
      word: 'table',
    });
    expect(decodeClientMsg(encode({ t: 'ping', id: 1, t0: 123 }))).toEqual({ t: 'ping', id: 1, t0: 123 });
  });

  it.each([
    ['not json', '{nope'],
    ['array', '[]'],
    ['unknown type', '{"t":"nuke"}'],
    ['submit without turnId', '{"t":"submit","word":"x"}'],
    ['submit with float turnId', '{"t":"submit","turnId":1.5,"word":"x"}'],
    ['submit with non-string word', '{"t":"submit","turnId":1,"word":5}'],
    ['oversized word', JSON.stringify({ t: 'submit', turnId: 1, word: 'x'.repeat(LIMITS.word + 1) })],
    ['oversized name', JSON.stringify({ t: 'join', name: 'x'.repeat(LIMITS.name + 1) })],
  ])('rejects %s', (_label, raw) => {
    expect(decodeClientMsg(raw)).toBeNull();
  });

  it('defaults an empty name', () => {
    expect(decodeClientMsg('{"t":"join","name":"   "}')).toEqual({ t: 'join', name: 'Player' });
  });
});

describe('decodeHostMsg', () => {
  it('accepts state and pong, rejects garbage', () => {
    expect(decodeHostMsg('{"t":"pong","id":2,"t0":5}')).toEqual({ t: 'pong', id: 2, t0: 5 });
    expect(decodeHostMsg('{"t":"state","snapshot":{"phase":"lobby"}}')?.t).toBe('state');
    expect(decodeHostMsg('{"t":"state"}')).toBeNull();
    expect(decodeHostMsg('xx')).toBeNull();
  });
});

describe('decodeUdp', () => {
  it('round-trips a typing packet carrying turnId, playerId, seq and the full string', () => {
    const p = { k: 'typing' as const, turnId: 4, playerId: 'p1', seq: 9, text: 'tab' };
    expect(decodeUdp(encode(p))).toEqual(p);
  });

  it('rejects malformed or oversized typing packets', () => {
    expect(decodeUdp('{"k":"typing","turnId":1,"playerId":"a","seq":"1","text":"x"}')).toBeNull();
    const big = { k: 'typing', turnId: 1, playerId: 'a', seq: 1, text: 'x'.repeat(LIMITS.typing + 1) };
    expect(decodeUdp(JSON.stringify(big))).toBeNull();
    expect(decodeUdp('{"k":"??"}')).toBeNull();
  });
});
