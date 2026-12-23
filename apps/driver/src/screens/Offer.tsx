import { useAudioPlayer } from 'expo-audio';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import { paymentLabel, secondsLeft } from '../rules';
import { ALARM } from './SilentAlert';
import type { Offer as OfferMsg } from '../state';
import type { useDriver } from '../useDriver';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });

export function Offer({ offer, pending, send }: { offer: OfferMsg; pending: boolean; send: ReturnType<typeof useDriver>['send'] }) {
  const [now, setNow] = useState(Date.now());
  const [offline, setOffline] = useState(false);
  const player = useAudioPlayer(require('../../assets/oferta.wav'));

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Alerta al llegar y cada 5 s; se corta al responder, al cerrarse la oferta o al cambiar de oferta.
  useEffect(() => {
    if (pending) { player.pause(); return; } // el player sigue vivo acá; en el cleanup puede estar ya liberado
    const alert = () => {
      Vibration.vibrate([0, 500, 300, 500]);
      player.seekTo(0);
      player.play();
    };
    alert();
    const t = setInterval(alert, 5000);
    return () => { clearInterval(t); Vibration.cancel(); };
  }, [offer.orderId, pending, player]);

  useEffect(() => setOffline(false), [offer.orderId]);

  const left = secondsLeft(offer.deadline, now);
  const expired = left === 0;
  const disabled = pending || expired;
  const reply = (accept: boolean) => setOffline(!send({ t: 'offer_reply', orderId: offer.orderId, accept }));

  return (
    <View style={styles.overlay}>
      <Text style={styles.address}>{offer.address}</Text>
      {offer.observation && <Text style={styles.line}>{offer.observation}</Text>}
      {offer.scheduledAt && <Text style={styles.line}>Programado {hhmm(offer.scheduledAt)}</Text>}
      <Text style={styles.line}>{paymentLabel(offer.payment)}</Text>
      <Text style={styles.count}>{expired ? 'Oferta vencida' : `${left} s`}</Text>
      {offline && <Text style={styles.offline}>Sin conexión, reintentá</Text>}
      <View style={styles.row}>
        <Pressable style={[styles.btn, { backgroundColor: '#16a34a' }, disabled && styles.disabled]} disabled={disabled} onPress={() => reply(true)}>
          <Text style={styles.btnText}>Aceptar</Text>
        </Pressable>
        <Pressable style={[styles.btn, { backgroundColor: '#c62828' }, disabled && styles.disabled]} disabled={disabled} onPress={() => reply(false)}>
          <Text style={styles.btnText}>Rechazar</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#fff', padding: 24, paddingTop: 72, paddingBottom: ALARM.top, justifyContent: 'center' },
  address: { fontSize: 32, fontWeight: '800', marginBottom: 16 },
  line: { fontSize: 20, marginBottom: 8 },
  count: { fontSize: 48, fontWeight: '800', textAlign: 'center', marginVertical: 24 },
  offline: { color: '#c62828', textAlign: 'center', fontWeight: '600', marginBottom: 12, fontSize: 16 },
  row: { flexDirection: 'row', gap: 12 },
  btn: { flex: 1, borderRadius: 16, paddingVertical: 28, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 24, fontWeight: '800' },
  disabled: { opacity: 0.4 },
});
