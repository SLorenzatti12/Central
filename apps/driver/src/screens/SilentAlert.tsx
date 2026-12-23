import { Pressable, StyleSheet, View } from 'react-native';

/** Alarma silenciosa: sin texto, sonido ni vibración. El punto pasa a azul cuando la central la recibió. */
export function SilentAlert({ received, onRaise }: { received: boolean; onRaise: () => void }) {
  return (
    <Pressable style={styles.touch} delayLongPress={2000} onLongPress={onRaise} android_disableSound accessibilityLabel="Estado">
      <View style={[styles.dot, received && styles.received]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  touch: { position: 'absolute', top: 40, right: 4, width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: '#fff', backgroundColor: 'rgba(0,0,0,0.35)' },
  received: { backgroundColor: '#1d4ed8' },
});
