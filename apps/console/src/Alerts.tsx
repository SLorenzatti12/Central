import type { Alert, LatLon } from '@central/core';
import { useState } from 'react';
import { api, errorText, type Wire } from './api';
import type { Live } from './live';
import { ago, whenLabel } from './time';

function AlertCard({ a, live, now, onFocus }: { a: Wire<Alert>; live: Live; now: Date; onFocus: (p: LatLon) => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fix = live.moviles[a.driverId]?.lastFix;
  const pos = fix?.pos ?? a.pos;
  const trip = Object.values(live.orders).find((o) => o.driverId === a.driverId && ['assigned', 'en_route', 'on_board'].includes(o.status));

  async function run(path: string, body?: object) {
    setError('');
    setBusy(true);
    try {
      await api('POST', `/alerts/${a.id}/${path}`, body);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function close(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return setError('Escribí qué pasó');
    void run('close', { note: note.trim() });
  }

  return (
    <li>
      <p className="alert-title" role="alert">ALERTA · {a.label}</p>
      <p>
        Avisó a las {whenLabel(a.at, now)}
        {' · '}{trip ? `En viaje: ${trip.address}${trip.destination ? ` → ${trip.destination}` : ''}` : 'Sin viaje en curso'}
        {' · '}{fix ? `Última posición ${ago(fix.at, now)}` : pos ? 'Posición del momento del aviso' : 'Sin posición'}
      </p>
      <p>No lo llames ni le mandes audios: puede haber alguien con el chofer.</p>
      <form onSubmit={close}>
        {pos && <button type="button" onClick={() => onFocus(pos)}>Ver en el mapa</button>}
        {a.ackedAt === null
          ? <button type="button" disabled={busy} onClick={() => void run('ack')}>Atendida</button>
          : <>
              <span>Atendida por {a.ackedBy ?? 'la central'} a las {whenLabel(a.ackedAt, now)}</span>
              <label>Qué pasó <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
              <button type="submit" disabled={busy}>Cerrar alerta</button>
            </>}
      </form>
      {error && <p>{error}</p>}
    </li>
  );
}

/** Alarma silenciosa de los choferes: sin sonido, por decisión del usuario. */
export function Alerts({ live, now, onFocus }: { live: Live; now: Date; onFocus: (p: LatLon) => void }) {
  const list = Object.values(live.alerts);
  if (!list.length) return null;
  return <ul className="alerts" aria-label="Alertas">{list.map((a) => <AlertCard key={a.id} a={a} live={live} now={now} onFocus={onFocus} />)}</ul>;
}
