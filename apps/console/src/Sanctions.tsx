import { useState } from 'react';
import { api } from './api';
import type { Live } from './live';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });

export function Sanctions({ live }: { live: Live }) {
  const [driverId, setDriverId] = useState('');
  const [minutes, setMinutes] = useState('30');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const label = (id: string) => live.moviles[id]?.label ?? id;

  async function run(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'error');
    }
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const min = Number(minutes);
    if (!driverId) return setError('Elegí un móvil');
    if (!Number.isInteger(min) || min < 1 || min > 720) return setError('Los minutos van de 1 a 720');
    if (!reason.trim()) return setError('Indicá el motivo');
    void run(async () => {
      await api('POST', '/sanctions', { driverId, minutes: min, reason: reason.trim().slice(0, 300) });
      setReason('');
    });
  }

  return (
    <section>
      <h2>Sanciones</h2>
      <ul>
        {Object.values(live.sanctions).map((s) => (
          <li key={s.id}>
            {label(s.driverId)} · {s.kind === 'auto' ? 'Automática' : 'Manual'} · hasta {hhmm(s.until)} · {s.reason}{' '}
            <button onClick={() => void run(() => api('POST', `/sanctions/${s.id}/lift`))}>Levantar</button>
          </li>
        ))}
      </ul>
      <form onSubmit={submit}>
        <label>Móvil{' '}
          <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
            <option value="">—</option>
            {Object.values(live.moviles).map((m) => <option key={m.driverId} value={m.driverId}>{m.label}</option>)}
          </select>
        </label>
        <label>Minutos <input type="number" min={1} max={720} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></label>
        <label>Motivo <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="submit">Sancionar</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
