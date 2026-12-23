import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../api';
import { MapWeb } from '../MapWeb';
import { fareLabel, finalLabel, meterAmount, money, nextStep, paymentLabel, STATUS_LABEL, unread } from '../rules';
import { Messages } from './Messages';
import { Offer } from './Offer';
import { ALARM, SilentAlert } from './SilentAlert';
import type { useDriver } from '../useDriver';

type Driver = ReturnType<typeof useDriver>;

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });

export function Home({ d }: { d: Driver }) {
  const { s, fix, gpsError, clearNote } = d;
  useEffect(() => {
    if (!s.note) return;
    const t = setTimeout(clearNote, 5000);
    return () => clearTimeout(t);
  }, [s.note, clearNote]);
  const [offline, setOffline] = useState(false);
  const [showMessages, setShowMessages] = useState(false);
  const [seenAt, setSeenAt] = useState<string | null>(null); // en memoria
  const lastAt = s.messages.at(-1)?.at ?? null;
  useEffect(() => { if (showMessages) setSeenAt(lastAt); }, [showMessages, lastAt]);
  const step = s.trip ? nextStep(s.trip.status) : null;
  useEffect(() => setOffline(false), [s.trip?.status]);
  const replaced = s.conn === 'replaced';
  const bar =
    s.conn === 'online' ? { bg: '#16a34a', text: 'Conectado' }
    : s.conn === 'connecting' ? { bg: '#6b7280', text: 'Conectando…' }
    : replaced ? { bg: '#c62828', text: 'Tu sesión se abrió en otro teléfono' }
    : { bg: '#c62828', text: 'Sin conexión — reconectando…' };
  const sanctioned = s.sanctionedUntil && new Date(s.sanctionedUntil).getTime() > Date.now();
  const busyTrip = s.trip !== null;

  return (
    <View style={styles.container}>
      <View style={[styles.bar, { backgroundColor: bar.bg }]}>
        <Text style={styles.barText}>{bar.text}</Text>
        {replaced && (
          <Pressable style={styles.barButton} onPress={d.logout}>
            <Text style={styles.barButtonText}>Volver a ingresar</Text>
          </Pressable>
        )}
      </View>
      {s.note && <Text style={styles.note}>{s.note}</Text>}
      {gpsError && <Text style={styles.gpsError}>{gpsError}</Text>}
      {sanctioned && <Text style={styles.sanction}>Sancionado hasta {hhmm(s.sanctionedUntil!)}</Text>}
      {s.trip && (
        <View style={styles.trip}>
          <Text style={styles.tripStatus}>{STATUS_LABEL[s.trip.status] ?? s.trip.status}</Text>
          <Text style={styles.tripAddress}>{s.trip.address}</Text>
          {s.trip.observation && <Text style={styles.tripLine}>{s.trip.observation}</Text>}
          {(s.trip.destination || s.trip.dropoff) && <Text style={styles.tripDest}>→ {s.trip.destination ?? 'Destino marcado en el mapa'}</Text>}
          <Text style={styles.tripLine}>{paymentLabel(s.trip.payment)}</Text>
          {fareLabel(s.trip) && <Text style={styles.tripDest}>{fareLabel(s.trip)}</Text>}
          {offline && <Text style={styles.offline}>Sin conexión, reintentá</Text>}
          {step && (
            <Pressable
              style={[styles.tripBtn, s.pending && styles.disabled]}
              disabled={s.pending}
              onPress={() => setOffline(!d.send({ t: 'trip', orderId: s.trip!.orderId, step: step.step }))}
            >
              <Text style={styles.tripBtnText}>{step.label}</Text>
            </Pressable>
          )}
        </View>
      )}
      {s.done && <Done key={s.done.orderId} d={d} trip={s.done} />}
      <View style={styles.map}>
        <MapWeb me={fix} target={(s.trip?.status === 'on_board' ? s.trip.dropoff : null) ?? s.trip?.pickup ?? null} />
      </View>
      <Pressable
        style={[styles.state, { backgroundColor: s.free ? '#facc15' : '#2563eb' }, busyTrip && styles.disabled]}
        disabled={busyTrip}
        onPress={() => d.setFree(!s.free)}
      >
        <Text style={[styles.stateText, { color: s.free ? '#111' : '#fff' }]}>{s.free ? 'LIBRE' : 'OCUPADO'}</Text>
      </Pressable>
      <Pressable onPress={() => setShowMessages(true)}>
        <Text style={styles.link}>
          Mensajes{unread(s.messages, seenAt) > 0 ? ` (${unread(s.messages, seenAt)})` : ''}
        </Text>
      </Pressable>
      <Pressable onPress={d.logout}>
        <Text style={styles.link}>Cerrar sesión</Text>
      </Pressable>
      {showMessages && <Messages d={d} onBack={() => setShowMessages(false)} />}
      {s.offer && <Offer offer={s.offer} pending={s.pending} send={d.send} />}
      <SilentAlert received={s.alert} onRaise={d.raiseAlert} />
    </View>
  );
}

/** Viaje finalizado. El importe de la tickera es opcional: vacío, "Listo" sólo cierra. */
function Done({ d, trip }: { d: Driver; trip: NonNullable<Driver['s']['done']> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = meterAmount(text);
  const close = () => d.dispatch({ t: 'clearDone' });
  const submit = async () => {
    if (!text.trim()) return close();
    if (amount === null) return setError('Escribí sólo números, sin puntos ni centavos');
    setBusy(true);
    setError(null);
    try {
      await api(d.base, d.token, 'POST', `/driver/orders/${trip.orderId}/meter`, { amount });
      close();
    } catch {
      setError('No se pudo guardar. Reintentá, o borrá el importe para cerrar');
      setBusy(false);
    }
  };
  return (
    <View style={styles.trip}>
      <Text style={styles.tripStatus}>Viaje finalizado</Text>
      <Text style={styles.tripAddress}>{finalLabel(trip)}</Text>
      {!trip.prepaid && (
        <>
          <Text style={styles.tripLine}>{paymentLabel(trip.payment)}</Text>
          <TextInput
            style={styles.meter} placeholder="Importe de la tickera (opcional)" placeholderTextColor="#6b7280"
            accessibilityLabel="Importe de la tickera, opcional" keyboardType="number-pad" maxLength={10}
            editable={!busy} value={text} onChangeText={(t) => { setText(t); setError(null); }}
          />
        </>
      )}
      {error && <Text style={styles.offline}>{error}</Text>}
      <Pressable style={[styles.tripBtn, busy && styles.disabled]} disabled={busy} onPress={submit}>
        <Text style={styles.tripBtnText}>{busy ? 'Guardando…' : amount === null ? 'Listo' : `Guardar ${money(amount)}`}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  bar: { paddingTop: 48, paddingBottom: 10, paddingHorizontal: 16, alignItems: 'center' },
  barText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  barButton: { marginTop: 8, backgroundColor: '#fff', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 16 },
  barButtonText: { color: '#c62828', fontWeight: '600' },
  gpsError: { color: '#c62828', textAlign: 'center', padding: 8, fontWeight: '600' },
  sanction: { textAlign: 'center', padding: 8, backgroundColor: '#fee2e2', color: '#991b1b', fontWeight: '600' },
  note: { textAlign: 'center', padding: 8, backgroundColor: '#fef3c7', color: '#92400e', fontWeight: '600' },
  map: { flex: 1 },
  trip: { padding: 16, backgroundColor: '#eff6ff' },
  tripStatus: { color: '#1d4ed8', fontWeight: '700', marginBottom: 4 },
  tripAddress: { fontSize: 22, fontWeight: '800', marginBottom: 4 },
  tripLine: { fontSize: 16, marginBottom: 4 },
  tripDest: { fontSize: 18, fontWeight: '700', marginBottom: 4 },
  offline: { color: '#c62828', fontWeight: '600', marginBottom: 8 },
  meter: { marginTop: 4, marginBottom: 4, borderWidth: 1, borderColor: '#93c5fd', borderRadius: 12, backgroundColor: '#fff', color: '#111', paddingHorizontal: 14, paddingVertical: 14, fontSize: 18 },
  tripBtn: { marginTop: 8, backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 18, alignItems: 'center' },
  tripBtnText: { color: '#fff', fontSize: 20, fontWeight: '800' },
  state: { margin: 16, marginRight: ALARM.right, borderRadius: 16, height: 90, justifyContent: 'center', alignItems: 'center' },
  stateText: { fontSize: 28, fontWeight: '800' },
  disabled: { opacity: 0.5 },
  link: { color: '#1a73e8', textAlign: 'center', fontSize: 16, paddingBottom: 16 },
});
