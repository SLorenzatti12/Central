import { useEffect, useState } from 'react';
import { api, session } from './api';
import type { Live } from './live';
import { movilLook } from './movilStatus';
import { hhmmss } from './time';

type Summary = { finishedAuto: number; finishedManual: number };

export function StatusBar({ live, now }: { live: Live; now: Date }) {
  const [trips, setTrips] = useState<number | null>(null);
  useEffect(() => {
    const load = () => api<{ summary: Summary }>('GET', '/shift/summary').then((r) => setTrips(r.summary.finishedAuto + r.summary.finishedManual)).catch(() => {}); // sin datos: queda '—'
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  const orders = Object.values(live.orders);
  const looks = Object.values(live.moviles).map((m) => movilLook(m).look);
  const n = (look: string) => looks.filter((l) => l === look).length;
  return (
    <footer className="statusbar">
      <span>Manual: {orders.filter((o) => o.status === 'manual').length}</span>
      <span>Activos: {orders.filter((o) => o.status !== 'manual' && o.status !== 'scheduled').length}</span>
      <span>Programados: {orders.filter((o) => o.status === 'scheduled').length}</span>
      <span>Móviles libres: {n('free')} · ocupados: {n('busy')} · sin señal: {n('no_signal')}</span>
      {session()?.username && <span>Operadora: {session()?.username}</span>}
      <span>Viajes del turno: {trips ?? '—'}</span>
      <span className="clock">{hhmmss(now.toISOString())}</span>
    </footer>
  );
}
