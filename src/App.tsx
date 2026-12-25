import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { loadWordData, type WordData } from './game/loadWords';
import { LobbyScreen, WaitingRoom } from './screens/LobbyScreen';
import { MatchScreen } from './screens/MatchScreen';
import type { MatchSession } from './session/types';

interface Active {
  session: MatchSession;
  cleanup: (() => Promise<void>) | undefined;
}

export default function App() {
  const [data, setData] = useState<WordData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [active, setActive] = useState<Active | null>(null);

  useEffect(() => {
    loadWordData().then(setData, (e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, []);

  const closing = useRef(false);
  const leave = useCallback(async () => {
    if (!active || closing.current) return;
    closing.current = true;
    try {
      await (active.cleanup ? active.cleanup() : active.session.close());
    } catch (error) {
      console.warn('Could not close the session cleanly', error);
    } finally {
      closing.current = false;
      setActive(null);
    }
  }, [active]);

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      {loadError ? (
        <Text style={styles.err}>Could not load word list: {loadError}</Text>
      ) : !data ? (
        <ActivityIndicator style={styles.center} color="#fff" />
      ) : active ? (
        <InSession session={active.session} onLeave={leave} />
      ) : (
        <LobbyScreen data={data} onSession={(session, cleanup) => setActive({ session, cleanup })} />
      )}
    </View>
  );
}

/** Lobby (waiting room) until the host starts, then the match screen. */
function InSession({ session, onLeave }: { session: MatchSession; onLeave: () => void }) {
  const view = useSyncExternalStore(session.store.subscribe, session.store.getState);
  const phase = view.snapshot?.phase ?? 'lobby';
  const left = useRef(false);

  // Host went away / connection dropped => back to the lobby.
  useEffect(() => {
    if (view.connection === 'closed' && !left.current) {
      left.current = true;
      onLeave();
    }
  }, [view.connection, onLeave]);

  return phase === 'lobby' ? (
    <WaitingRoom session={session} onLeave={onLeave} />
  ) : (
    <MatchScreen session={session} onLeave={onLeave} />
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#12131a' },
  center: { flex: 1 },
  err: { color: '#ff7b7b', padding: 40, fontSize: 16 },
});
