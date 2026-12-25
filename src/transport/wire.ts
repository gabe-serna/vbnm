import type { GameSnapshot, PlayerId, RejectReason } from '../game/types';
import type { TypingPacket } from '../game/typing';

/** Limits applied to untrusted input on the host. */
export const LIMITS = { name: 20, word: 40, typing: 64 } as const;

// ---- TCP messages -------------------------------------------------------

export type ClientMsg =
  | { t: 'join'; name: string }
  | { t: 'submit'; turnId: number; word: string }
  | { t: 'ping'; id: number; t0: number };

export type HostMsg =
  | { t: 'welcome'; playerId: PlayerId; snapshot: GameSnapshot }
  | { t: 'state'; snapshot: GameSnapshot }
  | { t: 'result'; turnId: number; ok: boolean; reason?: RejectReason; word?: string }
  | { t: 'pong'; id: number; t0: number }
  | { t: 'error'; reason: string };

// ---- UDP packets --------------------------------------------------------

export type UdpPacket = { k: 'typing' } & TypingPacket;

// ---- codec --------------------------------------------------------------

export const encode = (msg: ClientMsg | HostMsg | UdpPacket): string => JSON.stringify(msg);

function parse(data: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(data);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** Host-side decode of untrusted client input. Returns null for anything malformed. */
export function decodeClientMsg(data: string): ClientMsg | null {
  const m = parse(data);
  if (!m) return null;
  switch (m.t) {
    case 'join':
      return isStr(m.name, LIMITS.name) ? { t: 'join', name: m.name.trim() || 'Player' } : null;
    case 'submit':
      return isInt(m.turnId) && isStr(m.word, LIMITS.word) ? { t: 'submit', turnId: m.turnId, word: m.word } : null;
    case 'ping':
      return isInt(m.id) && typeof m.t0 === 'number' ? { t: 'ping', id: m.id, t0: m.t0 } : null;
    default:
      return null;
  }
}

/** Client-side decode. The host is trusted, so only the discriminator and key fields are checked. */
export function decodeHostMsg(data: string): HostMsg | null {
  const m = parse(data);
  if (!m) return null;
  switch (m.t) {
    case 'welcome':
      return typeof m.playerId === 'string' && typeof m.snapshot === 'object' && m.snapshot !== null
        ? (m as unknown as HostMsg)
        : null;
    case 'state':
      return typeof m.snapshot === 'object' && m.snapshot !== null ? (m as unknown as HostMsg) : null;
    case 'result':
      return isInt(m.turnId) && typeof m.ok === 'boolean' ? (m as unknown as HostMsg) : null;
    case 'pong':
      return isInt(m.id) && typeof m.t0 === 'number' ? { t: 'pong', id: m.id, t0: m.t0 } : null;
    case 'error':
      return typeof m.reason === 'string' ? { t: 'error', reason: m.reason } : null;
    default:
      return null;
  }
}

/** Decode a UDP packet (both directions; typing text is length-capped). */
export function decodeUdp(data: string): UdpPacket | null {
  const m = parse(data);
  if (!m) return null;
  switch (m.k) {
    case 'typing':
      return isInt(m.turnId) && typeof m.playerId === 'string' && isInt(m.seq) && isStr(m.text, LIMITS.typing)
        ? { k: 'typing', turnId: m.turnId, playerId: m.playerId, seq: m.seq, text: m.text }
        : null;
    default:
      return null;
  }
}
