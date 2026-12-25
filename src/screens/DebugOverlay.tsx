import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { RttSummary } from '../session/rtt';
import type { SessionView } from '../session/types';

const fmt = (n: number | null) => (n === null ? '–' : `${n.toFixed(0)}`);

function rttLine(label: string, r: RttSummary): string {
  if (r.samples === 0) return `${label}: no samples${r.lost ? ` (lost ${r.lost})` : ''}`;
  return `${label}: ${fmt(r.last)}ms  avg ${fmt(r.avg)}  min ${fmt(r.min)}  max ${fmt(r.max)}  lost ${r.lost}`;
}

/** Tap the pill to expand. Shows round-trip time to the host over TCP. */
export function DebugOverlay({ view }: { view: SessionView }) {
  const [open, setOpen] = useState(false);
  const d = view.debug;
  const isHost = view.role === 'host';
  const pill = isHost ? 'HOST' : d.tcpRtt.last !== null ? `${fmt(d.tcpRtt.last)}ms` : 'RTT …';

  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      <Pressable onPress={() => setOpen((o) => !o)} style={styles.pill} hitSlop={8}>
        <Text style={styles.pillText}>{pill}</Text>
      </Pressable>
      {open && (
        <View style={styles.panel}>
          <Text style={styles.line}>
            {view.role} · {view.transportKind} · {view.connection}
          </Text>
          <Text style={styles.line}>self: {view.selfId ?? '–'}</Text>
          {isHost ? (
            <Text style={styles.line}>RTT: n/a on host (clients measure it) · peers {d.peers}</Text>
          ) : (
            <Text style={styles.line}>{rttLine('TCP RTT', d.tcpRtt)}</Text>
          )}
          <Text style={styles.line}>
            typing sent {d.typingSent} · accepted {d.typingAccepted} · stale-dropped {d.typingDropped}
          </Text>
          {view.error && <Text style={[styles.line, styles.err]}>{view.error}</Text>}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', top: 54, right: 8, alignItems: 'flex-end', zIndex: 100 },
  pill: { backgroundColor: '#000a', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  pillText: { color: '#7CFC9A', fontFamily: 'Courier', fontSize: 12 },
  panel: { marginTop: 6, backgroundColor: '#000d', borderRadius: 8, padding: 8, maxWidth: 340 },
  line: { color: '#ddd', fontFamily: 'Courier', fontSize: 11, marginBottom: 2 },
  err: { color: '#ff7b7b' },
});
