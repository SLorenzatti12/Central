import { setAudioModeAsync } from 'expo-audio';
import { StatusBar } from 'expo-status-bar';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Home } from './src/screens/Home';
import { Login } from './src/screens/Login';
import { loadSession, type Session } from './src/session';
import { base, useDriver } from './src/useDriver';

// Solo se monta con sesión: mantiene el teléfono despierto en todas las pantallas, no en el login.
function KeepAwake() {
  useKeepAwake();
  return null;
}

function Driver({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const d = useDriver(session, onLogout);
  // Una vez por sesión: sin esto, con el interruptor de silencio del iPhone no suena el tono de oferta ni el audio.
  useEffect(() => { void setAudioModeAsync({ playsInSilentMode: true }).catch(() => {}); }, []);
  return <Home d={d} />;
}

export default function App() {
  // undefined = leyendo el almacenamiento; null = sin sesión.
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    loadSession().then(setSession, () => setSession(null));
  }, []);

  return (
    <View style={styles.container}>
      {session === undefined ? (
        <ActivityIndicator style={styles.center} />
      ) : session ? (
        <>
          <KeepAwake />
          <Driver session={session} onLogout={() => setSession(null)} />
        </>
      ) : (
        <Login base={base} onLoggedIn={setSession} />
      )}
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  center: { flex: 1 },
});
