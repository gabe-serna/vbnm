import type { GameSnapshot, PlayerId, RejectReason } from '../game/types';
import type { TypingView } from '../game/typing';
import type { Store } from '../util/store';
import type { RttSummary } from './rtt';

export type ConnectionState = 'idle' | 'connecting' | 'connected' | 'closed';

export interface LastResult {
  turnId: number;
  ok: boolean;
  reason?: RejectReason;
  word?: string;
  at: number;
}

export interface DebugInfo {
  tcpRtt: RttSummary;
  typingSent: number;
  typingAccepted: number;
  typingDropped: number;
  peers: number;
}

export interface SessionView {
  role: 'host' | 'client';
  transportKind: string;
  connection: ConnectionState;
  selfId: PlayerId | null;
  snapshot: GameSnapshot | null;
  /** Local clock time when `snapshot` arrived; used to count the bomb down smoothly. */
  snapshotAt: number;
  typing: TypingView | null;
  lastResult: LastResult | null;
  error: string | null;
  debug: DebugInfo;
}

/** What the UI talks to. Same surface for host and client. */
export interface MatchSession {
  readonly store: Store<SessionView>;
  /** Submit a word for the current turn. Ignored locally if it is not our turn. */
  submit(word: string): void;
  /** Send the full current input string (UDP). Ignored locally if it is not our turn. */
  sendTyping(text: string): void;
  /** Host only. */
  startMatch(): boolean;
  /** Host only. */
  playAgain(): void;
  close(): Promise<void>;
}
