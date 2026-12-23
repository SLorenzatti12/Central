import { Pressable, StyleSheet, Text } from 'react-native';

const SIZE = 90; // el alto del botón LIBRE/OCUPADO, que está al lado
const EDGE = 16;
/** Lugar fijo del botón en todas las pantallas; cada una deja libre este espacio para que no tape nada. */
export const ALARM = { bottom: 86, right: SIZE + EDGE + 12, top: 86 + SIZE + EDGE };

/** Alarma silenciosa: sin sonido, vibración ni carteles. Pasa a azul cuando la central la recibió. */
export function SilentAlert({ received, onRaise }: { received: boolean; onRaise: () => void }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.button, pressed && styles.pressed, received && styles.received]}
      delayLongPress={2000} onLongPress={onRaise} pressRetentionOffset={40} android_disableSound
      accessibilityRole="button" accessibilityLabel={received ? 'Alarma recibida por la central' : 'Alarma: mantener apretado 2 segundos'}
    >
      <Text style={styles.icon} allowFontScaling={false}>⚠️</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { position: 'absolute', bottom: ALARM.bottom, right: EDGE, width: SIZE, height: SIZE, borderRadius: 16, borderWidth: 4, borderColor: '#c62828', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: '#fecaca' },
  received: { borderColor: '#1d4ed8', backgroundColor: '#bfdbfe' },
  icon: { fontSize: 44 },
});
