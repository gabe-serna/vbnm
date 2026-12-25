import { type Clock, type Rng, type TimerHandle } from '../util/clock';
import { PromptBank } from './prompts';
import {
  DEFAULT_CONFIG,
  type GameConfig,
  type GameEvent,
  type GameSnapshot,
  type Phase,
  type PlayerId,
  type PlayerState,
  type SubmitResult,
} from './types';
import { normalizeWord } from './words';

interface ActiveTurn {
  turnId: number;
  playerId: PlayerId;
  prompt: string;
  startedAt: number;
}

export interface EngineDeps {
  words: ReadonlySet<string>;
  prompts: PromptBank;
  clock: Clock;
  rng: Rng;
  config?: Partial<GameConfig>;
}

/**
 * Authoritative game state machine. Runs ONLY on the host.
 * No networking in here: callers feed in submits/disconnects and listen via onChange.
 */
export class GameEngine {
  readonly config: GameConfig;
  private readonly words: ReadonlySet<string>;
  private readonly prompts: PromptBank;
  private readonly clock: Clock;
  private readonly rng: Rng;

  private phase: Phase = 'lobby';
  private players: PlayerState[] = [];
  private turn: ActiveTurn | null = null;
  private turnCounter = 0;
  private timer: TimerHandle | null = null;
  private used = new Set<string>();
  private recentPrompts: string[] = [];
  private winnerId: PlayerId | null = null;
  private eventSeq = 0;
  private lastEvent: GameEvent | null = null;
  private listeners = new Set<() => void>();

  constructor(deps: EngineDeps) {
    this.words = deps.words;
    this.prompts = deps.prompts;
    this.clock = deps.clock;
    this.rng = deps.rng;
    this.config = { ...DEFAULT_CONFIG, ...deps.config };
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ---- lobby ----------------------------------------------------------

  addPlayer(id: PlayerId, name: string): boolean {
    if (this.phase !== 'lobby') return false;
    const existing = this.players.find((p) => p.id === id);
    if (existing) {
      existing.name = name;
      existing.connected = true;
    } else {
      this.players.push({ id, name, lives: this.config.startingLives, score: 0, connected: true });
    }
    this.emitChange();
    return true;
  }

  hasPlayer(id: PlayerId): boolean {
    return this.players.some((p) => p.id === id);
  }

  /** Lobby: removes the player. In a match: eliminates them and skips their turn if needed. */
  removePlayer(id: PlayerId): void {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    if (this.phase === 'lobby') {
      this.players = this.players.filter((x) => x.id !== id);
      this.emitChange();
      return;
    }
    if (!p.connected) return;
    p.connected = false;
    if (this.phase === 'over') {
      this.emitChange();
      return;
    }
    p.lives = 0;
    this.record({ type: 'disconnected', playerId: id });
    if (this.checkGameOver()) return;
    if (this.turn?.playerId === id) this.advanceTurn();
    else this.emitChange();
  }

  start(): boolean {
    if (this.phase === 'playing') return false;
    const connected = this.players.filter((p) => p.connected);
    if (connected.length < this.config.minPlayers) return false;
    this.players = connected;
    for (const p of this.players) {
      p.lives = this.config.startingLives;
      p.score = 0;
    }
    this.used.clear();
    this.recentPrompts = [];
    this.winnerId = null;
    this.lastEvent = null;
    this.phase = 'playing';
    this.beginTurn(this.players[0]!.id);
    return true;
  }

  /** Back to the lobby after a finished match, keeping connected players. */
  reset(): void {
    if (this.phase !== 'over') return;
    this.clearTimer();
    this.turn = null;
    this.phase = 'lobby';
    this.winnerId = null;
    this.players = this.players.filter((p) => p.connected);
    for (const p of this.players) {
      p.lives = this.config.startingLives;
      p.score = 0;
    }
    this.emitChange();
  }

  // ---- play -----------------------------------------------------------

  submit(playerId: PlayerId, turnId: number, rawWord: string): SubmitResult {
    const t = this.turn;
    if (this.phase !== 'playing' || !t) return { ok: false, reason: 'not_playing' };
    if (turnId !== t.turnId) return { ok: false, reason: 'stale_turn' };
    // A busy/suspended JS thread can deliver a submit before an overdue timeout callback.
    if (this.clock.now() >= t.startedAt + this.config.turnMs) {
      this.onBombExploded(t.turnId);
      return { ok: false, reason: 'stale_turn' };
    }
    if (playerId !== t.playerId) return { ok: false, reason: 'not_your_turn' };

    const word = normalizeWord(rawWord);
    if (word.length < this.config.minWordLength) return { ok: false, reason: 'too_short' };
    if (!word.includes(t.prompt)) return { ok: false, reason: 'missing_prompt' };
    if (!this.words.has(word)) return { ok: false, reason: 'not_a_word' };
    if (this.used.has(word)) return { ok: false, reason: 'already_used' };

    this.used.add(word);
    const player = this.mustPlayer(playerId);
    player.score += word.length;
    this.record({ type: 'accepted', playerId, word });
    this.advanceTurn();
    return { ok: true, word };
  }

  // ---- read side ------------------------------------------------------

  /** True if `playerId` currently holds the bomb for `turnId`. Used to gate typing relays. */
  isActiveTurn(playerId: PlayerId, turnId: number): boolean {
    return this.phase === 'playing' && this.turn?.turnId === turnId && this.turn.playerId === playerId;
  }

  getPhase(): Phase {
    return this.phase;
  }

  snapshot(): GameSnapshot {
    const now = this.clock.now();
    const t = this.turn;
    return {
      phase: this.phase,
      players: this.players.map((p) => ({ ...p })),
      turn: t
        ? {
            turnId: t.turnId,
            playerId: t.playerId,
            prompt: t.prompt,
            durationMs: this.config.turnMs,
            remainingMs: Math.max(0, t.startedAt + this.config.turnMs - now),
          }
        : null,
      winnerId: this.winnerId,
      eventSeq: this.eventSeq,
      lastEvent: this.lastEvent,
    };
  }

  dispose(): void {
    this.clearTimer();
    this.listeners.clear();
  }

  // ---- internals ------------------------------------------------------

  private mustPlayer(id: PlayerId): PlayerState {
    const p = this.players.find((x) => x.id === id);
    if (!p) throw new Error(`unknown player ${id}`);
    return p;
  }

  private alive(): PlayerState[] {
    return this.players.filter((p) => p.lives > 0 && p.connected);
  }

  private record(event: GameEvent): void {
    this.eventSeq += 1;
    this.lastEvent = event;
  }

  private checkGameOver(): boolean {
    const alive = this.alive();
    if (alive.length > 1) return false;
    this.clearTimer();
    this.turn = null;
    this.phase = 'over';
    this.winnerId = alive[0]?.id ?? null;
    this.emitChange();
    return true;
  }

  private nextPlayerAfter(id: PlayerId | null): PlayerId {
    const alive = this.alive();
    if (id === null) return alive[0]!.id;
    const order = this.players;
    const start = order.findIndex((p) => p.id === id);
    for (let i = 1; i <= order.length; i++) {
      const cand = order[(start + i) % order.length]!;
      if (cand.lives > 0 && cand.connected) return cand.id;
    }
    return alive[0]!.id;
  }

  private advanceTurn(): void {
    if (this.checkGameOver()) return;
    this.beginTurn(this.nextPlayerAfter(this.turn?.playerId ?? null));
  }

  private beginTurn(playerId: PlayerId): void {
    this.clearTimer();
    const avoidCount = Math.min(8, this.prompts.size - 1);
    const avoid = new Set(avoidCount > 0 ? this.recentPrompts.slice(-avoidCount) : []);
    const prompt = this.prompts.pick(this.rng, avoid);
    this.recentPrompts.push(prompt);
    if (this.recentPrompts.length > 8) this.recentPrompts.shift();

    this.turnCounter += 1;
    const turnId = this.turnCounter;
    this.turn = { turnId, playerId, prompt, startedAt: this.clock.now() };
    // Bomb timer is owned by the host; clients only display a countdown.
    this.timer = this.clock.setTimeout(() => this.onBombExploded(turnId), this.config.turnMs);
    this.emitChange();
  }

  private onBombExploded(turnId: number): void {
    const t = this.turn;
    if (this.phase !== 'playing' || !t || t.turnId !== turnId) return;
    this.clearTimer();
    const player = this.mustPlayer(t.playerId);
    player.lives = Math.max(0, player.lives - 1);
    this.record({ type: 'timeout', playerId: player.id });
    if (player.lives === 0) {
      this.record({ type: 'eliminated', playerId: player.id });
    }
    this.advanceTurn();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private emitChange(): void {
    for (const l of [...this.listeners]) l();
  }
}
