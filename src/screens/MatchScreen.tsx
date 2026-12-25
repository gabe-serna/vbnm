import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { GameSnapshot, PlayerState } from '../game/types';
import type { MatchSession, SessionView } from '../session/types';
import { DebugOverlay } from './DebugOverlay';

function useView(session: MatchSession): SessionView {
  return useSyncExternalStore(session.store.subscribe, session.store.getState);
}

function useRemainingMs(view: SessionView): number {
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 100);
    return () => clearInterval(id);
  }, []);
  const turn = view.snapshot?.turn;
  if (!turn) return 0;
  return Math.max(0, turn.remainingMs - (Date.now() - view.snapshotAt));
}

function describeEvent(s: GameSnapshot): string {
  const e = s.lastEvent;
  if (!e) return '';
  const name = s.players.find((p) => p.id === e.playerId)?.name ?? e.playerId;
  switch (e.type) {
    case 'accepted':
      return `${name}: ${e.word}`;
    case 'timeout':
      return `${name} exploded 💥`;
    case 'eliminated':
      return `${name} is out`;
    case 'disconnected':
      return `${name} left`;
  }
}

export function MatchScreen({ session, onLeave }: { session: MatchSession; onLeave: () => void }) {
  const view = useView(session);
  const remaining = useRemainingMs(view);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [text, setText] = useState('');

  const snap = view.snapshot;
  const turn = snap?.turn ?? null;
  const myTurn = !!turn && turn.playerId === view.selfId && snap?.phase === 'playing';
  const turnId = turn?.turnId ?? null;

  // New turn => fresh input.
  useEffect(() => {
    setText('');
  }, [turnId]);

  // Keep a rejected word editable so the player can correct it without losing focus.
  const lastResult = view.lastResult;

  if (!snap) return <Text style={styles.muted}>Waiting for host…</Text>;

  const holder = snap.players.find((p) => p.id === turn?.playerId);
  const shownText = myTurn ? text : (view.typing?.text ?? '');
  const winner = snap.players.find((p) => p.id === snap.winnerId);

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <DebugOverlay view={view} />

      <View style={styles.players}>
        {snap.players.map((p) => (
          <PlayerRow key={p.id} p={p} active={p.id === turn?.playerId} self={p.id === view.selfId} />
        ))}
      </View>

      <View style={styles.center}>
        {snap.phase === 'over' ? (
          <>
            <Text style={styles.big}>{winner ? `${winner.name} wins!` : 'Nobody wins'}</Text>
            {view.role === 'host' && (
              <Pressable style={styles.btn} onPress={() => session.playAgain()}>
                <Text style={styles.btnText}>Back to lobby</Text>
              </Pressable>
            )}
          </>
        ) : (
          <>
            <Text style={styles.holder}>{myTurn ? 'Your turn!' : `${holder?.name ?? '…'}'s turn`}</Text>
            <Text style={styles.prompt}>{turn?.prompt.toUpperCase()}</Text>
            <Text style={styles.timer}>{(remaining / 1000).toFixed(1)}s</Text>
            <Text style={styles.typed}>{shownText || ' '}</Text>
            {lastResult && !lastResult.ok && lastResult.turnId === turnId && (
              <Text style={styles.err}>✗ {lastResult.reason}</Text>
            )}
          </>
        )}
        <Text style={styles.muted}>{describeEvent(snap)}</Text>
      </View>

      {/*
        ONE TextInput for the whole match. It is never unmounted and never blurred on submit
        (submitBehavior="submit"), so the keyboard stays up through other players' turns.
        Off-turn input is ignored: the controlled value stays '' and no packets are sent.
      */}
      <TextInput
        ref={inputRef}
        style={[styles.input, !myTurn && styles.inputDisabled]}
        value={myTurn ? text : ''}
        onChangeText={(next) => {
          if (!myTurn) return;
          const clean = next.toLowerCase();
          setText(clean);
          session.sendTyping(clean);
        }}
        onSubmitEditing={() => {
          if (!myTurn) return;
          session.submit(text);
        }}
        onBlur={() => setTimeout(() => inputRef.current?.focus(), 0)}
        editable
        maxLength={40}
        submitBehavior="submit"
        returnKeyType="send"
        autoFocus
        autoCorrect={false}
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        textContentType="none"
        keyboardType={Platform.OS === 'ios' ? 'ascii-capable' : 'visible-password'}
        importantForAutofill="no"
        placeholder={myTurn ? 'Type a word…' : 'Wait for your turn'}
        placeholderTextColor="#667"
      />

      <Pressable onPress={onLeave} style={styles.leave}>
        <Text style={styles.muted}>Leave</Text>
      </Pressable>
    </KeyboardAvoidingView>
  );
}

function PlayerRow({ p, active, self }: { p: PlayerState; active: boolean; self: boolean }) {
  return (
    <View style={[styles.row, active && styles.rowActive, !p.connected && styles.rowGone]}>
      <Text style={styles.rowName}>
        {p.name}
        {self ? ' (you)' : ''}
      </Text>
      <Text style={styles.rowStat}>
        {'❤️'.repeat(Math.max(0, p.lives)) || '☠️'}  {p.score}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#12131a', paddingTop: 60, paddingHorizontal: 16, paddingBottom: 12 },
  players: { gap: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', padding: 8, borderRadius: 8, backgroundColor: '#1d1f2b' },
  rowActive: { borderWidth: 2, borderColor: '#ffb020' },
  rowGone: { opacity: 0.4 },
  rowName: { color: '#fff', fontSize: 16 },
  rowStat: { color: '#fff', fontSize: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  holder: { color: '#aab', fontSize: 18 },
  prompt: { color: '#ffb020', fontSize: 72, fontWeight: '800', letterSpacing: 4 },
  timer: { color: '#fff', fontSize: 24, fontVariant: ['tabular-nums'] },
  typed: { color: '#7CFC9A', fontSize: 28, minHeight: 36 },
  big: { color: '#fff', fontSize: 32, fontWeight: '700' },
  err: { color: '#ff7b7b', fontSize: 16 },
  muted: { color: '#778', fontSize: 14 },
  input: { backgroundColor: '#fff', borderRadius: 10, padding: 14, fontSize: 20 },
  inputDisabled: { backgroundColor: '#8a8d99' },
  btn: { backgroundColor: '#3b82f6', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10, marginTop: 12 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  leave: { alignItems: 'center', paddingTop: 10 },
});
