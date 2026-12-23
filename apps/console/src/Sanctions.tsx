import { useState } from 'react';
import { api, errorText } from './api';
import { Card } from './Card';
import type { Live } from './live';
import { hhmm } from './time';


export function Sanctions({ live, now }: { live: Live; now: Date }) {
  const [driverId, setDriverId] = useState('');
  const [minutes, setMinutes] = useState('30');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const current = Object.values(live.sanctions).filter((s) => new Date(s.until) > now);
  const label = (id: string) => live.moviles[id]?.label ?? id;

  async function run(fn: () => Promise<unknown>) {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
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
    <div className="page">
      <section>
        <div className="picks">
          <h3>Vigentes</h3>
          {current.length === 0 && <p className="empty">Ningún móvil sancionado</p>}
          <ul className="rows">
            {current.map((s) => (
              <li key={s.id}>
                <strong>{label(s.driverId)}</strong>
                <span>{s.kind === 'auto' ? 'Automática' : 'Manual'}, hasta las {hhmm(s.until)}</span>
                <span className="why">{s.reason}</span>
                <button disabled={busy} onClick={() => void run(() => api('POST', `/sanctions/${s.id}/lift`))}>Levantar</button>
              </li>
            ))}
          </ul>
        </div>
        <Card title="Nueva sanción" action="Sancionar" disabled={busy} hint="No recibe viajes hasta que se cumpla el tiempo" error={error} onEdit={() => setError('')} onSubmit={submit}>
          <label className="field"><span>Móvil</span>
            <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">Elegí un móvil</option>
              {Object.values(live.moviles).map((m) => <option key={m.driverId} value={m.driverId}>{m.label}</option>)}
            </select>
          </label>
          <label className="field"><span>Minutos</span><input type="number" min={1} max={720} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></label>
          <label className="field wide"><span>Motivo</span><input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
        </Card>
      </section>
    </div>
  );
}
