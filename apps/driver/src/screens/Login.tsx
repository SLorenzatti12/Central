import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { login } from '../api';
import { saveSession, type Session } from '../session';

type Props = { base: string; onLoggedIn: (s: Session) => void };

export function Login({ base, onLoggedIn }: Props) {
  const [username, setUsername] = useState('');
  // La contraseña vive solo en memoria: se reusa para repetir el login al elegir auto.
  const [password, setPassword] = useState('');
  const [vehicles, setVehicles] = useState<{ id: string; label: string }[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(vehicleId?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    const r = await login(base, username.trim(), password, vehicleId);
    if (r.ok) {
      const s = { token: r.token, vehicleId: r.vehicleId };
      await saveSession(s);
      onLoggedIn(s);
      return;
    }
    if ('chooseVehicle' in r) setVehicles(r.chooseVehicle);
    else {
      setVehicles(null);
      setError(r.error);
    }
    setBusy(false);
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Central — Chofer</Text>
      {vehicles ? (
        <>
          <Text style={styles.label}>Elegí el auto</Text>
          {vehicles.map((v) => (
            <Pressable key={v.id} style={[styles.button, busy && styles.disabled]} disabled={busy} onPress={() => submit(v.id)}>
              <Text style={styles.buttonText}>{v.label}</Text>
            </Pressable>
          ))}
          <Pressable disabled={busy} onPress={() => setVehicles(null)}>
            <Text style={styles.link}>Volver</Text>
          </Pressable>
        </>
      ) : (
        <>
          <TextInput
            style={styles.input}
            placeholder="Usuario"
            autoCapitalize="none"
            autoCorrect={false}
            value={username}
            onChangeText={setUsername}
          />
          <TextInput style={styles.input} placeholder="Contraseña" secureTextEntry value={password} onChangeText={setPassword} />
          <Pressable
            style={[styles.button, (busy || !username || !password) && styles.disabled]}
            disabled={busy || !username || !password}
            onPress={() => submit()}
          >
            <Text style={styles.buttonText}>Ingresar</Text>
          </Pressable>
        </>
      )}
      {busy && <ActivityIndicator style={styles.gap} />}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#fff' },
  title: { fontSize: 24, fontWeight: '600', marginBottom: 24, textAlign: 'center' },
  label: { fontSize: 18, marginBottom: 12 },
  input: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 12, fontSize: 16, marginBottom: 12 },
  button: { backgroundColor: '#1a73e8', borderRadius: 8, padding: 14, alignItems: 'center', marginBottom: 12 },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  link: { color: '#1a73e8', textAlign: 'center', fontSize: 16, padding: 8 },
  error: { color: '#c62828', textAlign: 'center', marginTop: 8 },
  gap: { marginTop: 8 },
});
