export type PlayerId = string;

/** The host always plays under this id. Transports use it as the host's peer id too. */
export const HOST_ID: PlayerId = 'host';

export type Phase = 'lobby' | 'playing' | 'over';

export interface GameConfig {
  startingLives: number;
  /** Bomb fuse per turn, owned by the host. */
  turnMs: number;
  minPlayers: number;
  minWordLength: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  startingLives: 3,
  turnMs: 10_000,
  minPlayers: 2,
  minWordLength: 2,
};

export interface PlayerState {
  id: PlayerId;
  name: string;
  lives: number;
  score: number;
  connected: boolean;
}

/** Turn as sent on the wire: clients count down locally from `remainingMs`. */
export interface TurnState {
  turnId: number;
  playerId: PlayerId;
  prompt: string;
  durationMs: number;
  remainingMs: number;
}

export type GameEvent =
  | { type: 'accepted'; playerId: PlayerId; word: string }
  | { type: 'timeout'; playerId: PlayerId }
  | { type: 'eliminated'; playerId: PlayerId }
  | { type: 'disconnected'; playerId: PlayerId };

export interface GameSnapshot {
  phase: Phase;
  players: PlayerState[];
  turn: TurnState | null;
  winnerId: PlayerId | null;
  /** Monotonic; lets clients tell a new event from a re-sent snapshot. */
  eventSeq: number;
  lastEvent: GameEvent | null;
}

export type RejectReason =
  | 'not_playing'
  | 'stale_turn'
  | 'not_your_turn'
  | 'too_short'
  | 'missing_prompt'
  | 'not_a_word'
  | 'already_used';

export type SubmitResult = { ok: true; word: string } | { ok: false; reason: RejectReason };
