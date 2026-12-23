import * as SecureStore from 'expo-secure-store';

export type Session = { token: string; vehicleId: string };

const KEY = 'central.session';

export async function loadSession(): Promise<Session | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    return s?.token && s?.vehicleId ? { token: s.token, vehicleId: s.vehicleId } : null;
  } catch {
    return null;
  }
}

export const saveSession = (s: Session) => SecureStore.setItemAsync(KEY, JSON.stringify(s));
export const clearSession = () => Promise.all([SecureStore.deleteItemAsync(KEY), saveAlertAt(null)]);

// Alarma silenciosa sin confirmar: sobrevive a que cierren la app.
const ALERT = 'central.alert';
export const loadAlertAt = async (): Promise<number | null> => Number(await SecureStore.getItemAsync(ALERT)) || null;
export const saveAlertAt = (at: number | null) =>
  at === null ? SecureStore.deleteItemAsync(ALERT) : SecureStore.setItemAsync(ALERT, String(at));
