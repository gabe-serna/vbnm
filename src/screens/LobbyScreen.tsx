import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { GameEngine } from '../game/engine';
import type { WordData } from '../game/loadWords';
import { ClientSession } from '../session/ClientSession';
import { HostSession } from '../session/HostSession';
import type { MatchSession } from '../session/types';
import { createDemo, type Demo } from '../testing/demo';
import { NativeTransport } from '../transport/NativeTransport';
import type { HostInfo } from '../transport/Transport';
import { systemClock } from '../util/clock';

export interface LobbyProps {
  data: WordData;
  onSession(session: MatchSession, cleanup?: () => Promise<void>): void;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Pre-session lobby: pick a name, host a game, or join a discovered one. */
export function LobbyScreen({ data, onSession }: LobbyProps) {
  const [name, setName] = useState('Player');
  const [hosts, setHosts] = useState<HostInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const discovery = useRef<NativeTransport | null>(null);
  const handedOff = useRef(false);

  const lanAvailable = NativeTransport.isAvailable();

  // Only start discovery in builds that actually contain the LAN module.
  useEffect(() => {
    if (!lanAvailable) return;
    const t = new NativeTransport();
    discovery.current = t;
    handedOff.current = false;
    const unsub = t.subscribe({
      onHostsChanged: setHosts,
      onError: setError,
    });
    try {
      t.startDiscovery();
    } catch (e) {
      setError(`LAN discovery failed: ${errMsg(e)}`);
    }
    return () => {
      unsub();
      // If hosting or joining succeeded, the session owns this transport now.
      if (!handedOff.current) void t.close().catch(() => {});
      discovery.current = null;
    };
  }, [lanAvailable]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const host = () =>
    run(async () => {
      const transport = discovery.current;
      if (!transport) return;
      const engine = new GameEngine({ words: data.words, prompts: data.prompts, clock: systemClock, rng: Math.random });
      const session = new HostSession({ transport, engine, clock: systemClock, hostName: name.trim() || 'Host' });
      await session.open();
      transport.stopDiscovery();
      handedOff.current = true;
      onSession(session);
    });

  const join = (h: HostInfo) =>
    run(async () => {
      const transport = discovery.current;
      if (!transport) return;
      const session = new ClientSession({ transport, clock: systemClock, playerName: name.trim() || 'Player' });
      await session.join(h);
      transport.stopDiscovery();
      handedOff.current = true;
      onSession(session);
    });

  const demo = () =>
    run(async () => {
      const d: Demo = await createDemo({
        words: data.words,
        prompts: data.prompts,
        hostName: name.trim() || 'You',
        fakePlayerNames: ['Ada', 'Bob', 'Cleo'],
      });
      onSession(d.host, () => d.close());
    });

  return (
    <View style={styles.root}>
      <Text style={styles.title}>💣 Word Bomb</Text>
      <Text style={styles.muted}>{data.words.size.toLocaleString()} words · {data.prompts.size} prompts</Text>

      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder="Your name"
        placeholderTextColor="#667"
        maxLength={20}
        autoCorrect={false}
        spellCheck={false}
      />

      {lanAvailable ? (
        <>
          <Pressable style={[styles.btn, busy && styles.disabled]} disabled={busy} onPress={host}>
            <Text style={styles.btnText}>Host a game</Text>
          </Pressable>
          <Text style={styles.section}>Nearby games</Text>
          <FlatList
            style={styles.list}
            data={hosts}
            keyExtractor={(h) => h.id}
            ListEmptyComponent={<Text style={styles.muted}>Searching the local network…</Text>}
            renderItem={({ item }) => (
              <Pressable style={styles.host} disabled={busy} onPress={() => join(item)}>
                <Text style={styles.hostText}>{item.name}</Text>
                <Text style={styles.muted}>Join ›</Text>
              </Pressable>
            )}
          />
        </>
      ) : (
        <Text style={styles.muted}>Offline only. LAN play needs a Word Bomb iOS development build.</Text>
      )}

      {error && <Text style={styles.err}>{error}</Text>}

      <Pressable style={[styles.btn, styles.btnAlt, busy && styles.disabled]} disabled={busy} onPress={demo}>
        <Text style={styles.btnText}>Offline demo (3 bots, in-memory)</Text>
      </Pressable>
    </View>
  );
}

/** Shown after hosting/joining, until the host starts the match. */
export function WaitingRoom({ session, onLeave }: { session: MatchSession; onLeave: () => void }) {
  const view = useSyncExternalStore(session.store.subscribe, session.store.getState);
  const players = view.snapshot?.players ?? [];
  const isHost = view.role === 'host';

  return (
    <View style={styles.root}>
      <Text style={styles.title}>{isHost ? 'Your lobby' : 'Joined lobby'}</Text>
      <Text style={styles.muted}>
        {view.transportKind} · {view.connection}
      </Text>
      {players.map((p) => (
        <Text key={p.id} style={styles.hostText}>
          • {p.name}
          {p.id === view.selfId ? ' (you)' : ''}
        </Text>
      ))}
      {view.error && <Text style={styles.err}>{view.error}</Text>}
      {isHost ? (
        <Pressable
          style={[styles.btn, players.length < 2 && styles.disabled]}
          disabled={players.length < 2}
          onPress={() => session.startMatch()}
        >
          <Text style={styles.btnText}>{players.length < 2 ? 'Need 2+ players' : 'Start match'}</Text>
        </Pressable>
      ) : (
        <Text style={styles.muted}>Waiting for the host to start…</Text>
      )}
      <Pressable style={[styles.btn, styles.btnAlt]} onPress={onLeave}>
        <Text style={styles.btnText}>Leave</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#12131a', paddingTop: 70, paddingHorizontal: 20, gap: 12 },
  title: { color: '#fff', fontSize: 32, fontWeight: '800' },
  section: { color: '#aab', fontSize: 16, marginTop: 8 },
  muted: { color: '#778', fontSize: 14 },
  err: { color: '#ff7b7b', fontSize: 14 },
  input: { backgroundColor: '#1d1f2b', color: '#fff', borderRadius: 10, padding: 12, fontSize: 18 },
  btn: { backgroundColor: '#3b82f6', padding: 14, borderRadius: 10, alignItems: 'center' },
  btnAlt: { backgroundColor: '#475069' },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  list: { flexGrow: 0, maxHeight: 220 },
  host: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: '#1d1f2b', padding: 14, borderRadius: 10, marginBottom: 8 },
  hostText: { color: '#fff', fontSize: 18 },
});
