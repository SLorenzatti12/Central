import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from './src/api';
import { Login } from './src/screens/Login';
import { serverUrl } from './src/serverUrl';
import { clearSession, loadSession, type Session } from './src/session';

const base = serverUrl(Constants.expoConfig?.hostUri, process.env.EXPO_PUBLIC_SERVER_URL);

export default function App() {
  // undefined = leyendo el almacenamiento; null = sin sesión.
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    loadSession().then(setSession, () => setSession(null));
  }, []);

  async function logout() {
    if (session) await api(base, session.token, 'POST', '/auth/logout').catch(() => {});
    await clearSession();
    setSession(null);
  }

  return (
    <View style={styles.container}>
      {session === undefined ? (
        <ActivityIndicator />
      ) : session ? (
        <>
          <Text style={styles.title}>Sesión iniciada</Text>
          <Pressable style={styles.button} onPress={logout}>
            <Text style={styles.buttonText}>Cerrar sesión</Text>
          </Pressable>
        </>
      ) : (
        <Login base={base} onLoggedIn={setSession} />
      )}
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', justifyContent: 'center' },
  title: { fontSize: 22, fontWeight: '600', marginBottom: 16, textAlign: 'center' },
  button: { backgroundColor: '#1a73e8', borderRadius: 8, padding: 14, alignItems: 'center', margin: 24 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
