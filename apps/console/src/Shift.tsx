import { useEffect, useState } from 'react';
import { api, errorText } from './api';

type Summary = { finishedAuto: number; finishedManual: number; cancelled: number; stillManual: number; scheduledPending: { id: string; scheduledAt: string; address: string }[] };
type Closure = { closedAt: string; summary: Summary; lostItems: string; complaints: string; notes: string };

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });

function SummaryView({ s }: { s: Summary }) {
  return (
    <>
      <p>Viajes automáticos: {s.finishedAuto}</p>
      <p>Viajes manuales: {s.finishedManual}</p>
      <p>Cancelados: {s.cancelled}</p>
      <p>Sin chofer: {s.stillManual}</p>
      <p>Programados pendientes:</p>
      <ul>{s.scheduledPending.map((p) => <li key={p.id}>{hhmm(p.scheduledAt)} {p.address}</li>)}</ul>
    </>
  );
}

export function Shift() {
  const [last, setLast] = useState<Closure | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [text, setText] = useState({ lostItems: '', complaints: '', notes: '' });
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ closure?: Closure | null }>('GET', '/shift/last')
      .then((r) => setLast(r?.closure && typeof r.closure === 'object' ? r.closure : null))
      .catch(() => {}); // sin último cierre que mostrar no se bloquea la consola
  }, []);

  async function run(fn: () => Promise<void>) {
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
  const field = (k: keyof typeof text, name: string) => (
    <label>{name} <textarea value={text[k]} onChange={(e) => setText({ ...text, [k]: e.target.value })} /></label>
  );

  return (
    <section>
      <button onClick={() => void run(async () => { setSummary((await api<{ summary: Summary }>('GET', '/shift/summary')).summary); setClosed(false); })}>Cerrar turno</button>
      {closed && <p role="status">Turno cerrado</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {last && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Último cierre de turno">
          <h2>Último cierre de turno</h2>
          <p>{new Date(last.closedAt).toLocaleString('es-AR')}</p>
          <SummaryView s={last.summary} />
          <p>Objetos perdidos: {last.lostItems}</p>
          <p>Reclamos: {last.complaints}</p>
          <p>Observaciones: {last.notes}</p>
          <button onClick={() => setLast(null)}>Entendido</button>
        </div>
      )}
      {summary && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Cerrar turno">
          <h2>Cerrar turno</h2>
          <SummaryView s={summary} />
          {field('lostItems', 'Objetos perdidos')}
          {field('complaints', 'Reclamos')}
          {field('notes', 'Observaciones')}
          <button disabled={busy} onClick={() => void run(async () => { await api('POST', '/shift/close', text); setSummary(null); setText({ lostItems: '', complaints: '', notes: '' }); setClosed(true); })}>Confirmar cierre</button>
          <button onClick={() => setSummary(null)}>Cancelar</button>
        </div>
      )}
    </section>
  );
}
