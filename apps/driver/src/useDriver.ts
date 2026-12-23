import type { DriverMsg } from '@central/core';
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api } from './api';
import { Conn } from './conn';
import { shouldSendFix } from './rules';
import { serverUrl } from './serverUrl';
import { clearSession, loadAlertAt, saveAlertAt, type Session } from './session';
import { INITIAL, reduce, type DriverState } from './state';

export const base = serverUrl(Constants.expoConfig?.hostUri, process.env.EXPO_PUBLIC_SERVER_URL);

type Fix = { lat: number; lon: number };

export function useDriver(session: Session, onLogout: () => void) {
  const [s, dispatch] = useReducer(reduce, INITIAL);
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const conn = useRef<Conn | null>(null);
  // Conn lee estos valores al (re)conectar: siempre los últimos.
  const live = useRef<{ s: DriverState; fix: Fix | null }>({ s, fix });
  live.current = { s, fix };
  const lastSent = useRef<{ lat: number; lon: number; at: number } | null>(null);
  const away = useRef(false);
  const logoutRef = useRef(onLogout);
  logoutRef.current = onLogout;

  useEffect(() => {
    const c = new Conn({
      base, token: session.token, dispatch,
      onLogout: () => { void clearSession(); logoutRef.current(); },
      getFree: () => live.current.s.free,
      getFix: () => live.current.fix,
      getLastMessageAt: () => live.current.s.messages.at(-1)?.at ?? null,
    });
    conn.current = c;
    c.start();
    return () => { c.stop(); conn.current = null; };
  }, [session.token]);

  // Fuera de la app el teléfono la congela: se avisa a la central para que no le ofrezca viajes que no vería.
  // 'inactive' (centro de control, una llamada que entra) no cuenta: la app sigue andando.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background' && !away.current) {
        away.current = true;
        conn.current?.send({ t: 'away' });
      } else if (st === 'active' && away.current) {
        away.current = false;
        dispatch({ t: 'back' });
        conn.current?.resume();
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let sub: Location.LocationSubscription | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (perm.status !== 'granted') { setGpsError('Activá la ubicación para recibir viajes'); return; }
      setGpsError(null);
      const push = (p: Fix) => {
        if (away.current) return; // una lectura tardía lo mostraría con señal
        const now = Date.now();
        if (!shouldSendFix(lastSent.current, p, now)) return;
        if (conn.current?.send({ t: 'fix', ...p })) lastSent.current = { ...p, at: now };
      };
      const w = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, distanceInterval: 10 },
        (loc) => {
          const p = { lat: loc.coords.latitude, lon: loc.coords.longitude };
          setFix(p);
          push(p);
        },
      );
      // Parado, el SO no emite lecturas; el servidor da "sin señal" a los 45 s sin fix, así que se reenvía el último punto.
      if (cancelled) { w.remove(); return; }
      sub = w;
      timer = setInterval(() => { if (live.current.fix) push(live.current.fix); }, 10_000);
    })().catch(() => setGpsError('Activá la ubicación para recibir viajes'));
    return () => { cancelled = true; sub?.remove(); if (timer) clearInterval(timer); };
  }, []);

  // Alarma silenciosa: se reintenta hasta que la central la confirma. Repetirla no crea otra.
  useEffect(() => { loadAlertAt().then((at) => { if (at) dispatch({ t: 'alert', at }); }, () => {}); }, []);
  useEffect(() => { if (s.alert) void saveAlertAt(null).catch(() => {}); }, [s.alert]);
  useEffect(() => {
    const at = s.alertAt;
    if (at === null) return;
    const push = () => conn.current?.send({ t: 'alert', agoSec: Math.min(86_400, Math.max(0, (Date.now() - at) / 1000)) });
    push();
    const t = setInterval(push, 5000);
    return () => clearInterval(t);
  }, [s.alertAt, s.conn]);

  const raiseAlert = useCallback(() => {
    if (live.current.s.alert || live.current.s.alertAt !== null) return;
    const at = Date.now();
    dispatch({ t: 'alert', at });
    void saveAlertAt(at).catch(() => {});
  }, []);

  const send = useCallback((m: DriverMsg): boolean => {
    const ok = conn.current?.send(m) ?? false;
    if (ok) dispatch({ t: 'sent' });
    return ok;
  }, []);

  const clearNote = useCallback(() => dispatch({ t: 'clearNote' }), []);

  const setFree = useCallback((free: boolean) => {
    dispatch({ t: 'free', free });
    conn.current?.send({ t: 'state', state: free ? 'free' : 'busy' }); // si no hay socket, Conn lo manda al reconectar
  }, []);

  const logout = useCallback(async () => {
    await api(base, session.token, 'POST', '/auth/logout').catch(() => {});
    await clearSession();
    onLogout();
  }, [session.token, onLogout]);

  return { s, dispatch, send, clearNote, setFree, raiseAlert, logout, fix, gpsError, base, token: session.token };
}
