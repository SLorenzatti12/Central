import { useEffect, useRef, useState } from 'react';
import { api, errorText } from './api';
import type { Live } from './live';
import type { Exclusion } from '@central/core';
import { Icon } from './icons';
import { FILTERS } from './OrderForm';
import { movilShort } from './movilStatus';
import { hhmm, hhmmss, km, money, whenLabel } from './time';

type O = Live['orders'][string];
type Candidates = { candidates: { driverId: string; label: string; etaSec: number | null }[]; degraded: boolean; excluded?: Partial<Record<Exclusion, number>> };

// [singular, plural]; el orden es el de la explicación
const WHY: [Exclusion, string, string][] = [
  ['busy', 'ocupado', 'ocupados'], ['disconnected', 'desconectado', 'desconectados'], ['no_signal', 'sin señal', 'sin señal'],
  ['offering', 'con una oferta pendiente', 'con ofertas pendientes'], ['sanctioned', 'sancionado', 'sancionados'],
  ['alert', 'con una alerta', 'con alertas'],
  ['filters', 'no cumple los filtros', 'no cumplen los filtros'],
];
const FILTER_LABEL = Object.fromEntries(FILTERS) as Record<string, string>;

/** "Sin candidatos: 2 ocupados, 3 no cumplen los filtros (Transferencia)". */
export function noCandidates(excluded: Candidates['excluded'], filters: string[]): string {
  const parts = WHY.flatMap(([k, one, many]) => {
    const n = excluded?.[k] ?? 0;
    if (!n) return [];
    const txt = `${n} ${n === 1 ? one : many}`;
    return [k === 'filters' && filters.length ? `${txt} (${filters.map((f) => FILTER_LABEL[f] ?? f).join(', ')})` : txt];
  });
  if (parts.length) return `Sin candidatos: ${parts.join(', ')}`;
  // la flota sólo lista móviles que se conectaron; vacía = nadie conectado
  return excluded ? 'Sin candidatos: no hay móviles conectados' : 'Sin candidatos';
}
type Ev = { at: string; event: { type: string }; actor: string };

const STATUS: Record<string, string> = { scheduled: 'Programado', pending: 'Pendiente', offered: 'Ofrecido', manual: 'Manual', assigned: 'Asignado', en_route: 'En camino', on_board: 'Con pasajero' };
const EVENT: Record<string, string> = { created: 'Creado', dispatch: 'Despachado', offer: 'Ofrecido', accept: 'Aceptado', reject: 'Rechazado', to_manual: 'A manual', start_route: 'En camino', pickup: 'Con pasajero', finish: 'Finalizado', cancel: 'Cancelado' };
const p2 = (n: number) => String(n).padStart(2, '0');

export function waitLabel(createdAt: string, now: Date): string {
  const s = Math.max(0, Math.floor((now.getTime() - new Date(createdAt).getTime()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${p2(m)}:${p2(s % 60)}` : `${m}:${p2(s % 60)}`;
}

function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.frequency.value = 880;
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
    osc.onended = () => void ctx.close();
  } catch {
    // sin audio o bloqueado por el navegador: queda la alarma visual
  }
}

function Row({ o, live, now, manual }: { o: O; live: Live; now: Date; manual: boolean }) {
  const [panel, setPanel] = useState<'assign' | 'cancel' | 'history' | null>(null);
  const [cands, setCands] = useState<Candidates | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const detail = useRef<HTMLTableRowElement>(null);
  useEffect(() => { detail.current?.scrollIntoView?.({ block: 'nearest' }); }, [panel, cands, events, error]); // la tabla se desplaza por dentro: el detalle no queda tapado
  const actor = (a: string) => (a === 'system' ? 'Sistema' : live.moviles[a]?.label ?? 'Central');

  async function run(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    }
  }
  const open = (p: typeof panel) => {
    setPanel(panel === p ? null : p);
    if (panel === p) return;
    if (p === 'assign') void run(async () => { setCands(await api<Candidates>('GET', `/orders/${o.id}/candidates`)); setPanel('assign'); });
    if (p === 'history') void run(async () => { setEvents(await api<Ev[]>('GET', `/orders/${o.id}/events`)); setPanel('history'); });
  };
  const cancel = () => {
    if (!reason.trim()) return setError('Indicá el motivo');
    void run(async () => { await api('POST', `/orders/${o.id}/cancel`, { reason: reason.trim().slice(0, 300) }); setPanel(null); });
  };

  const movil = o.driverId ? (live.moviles[o.driverId] ? movilShort(live.moviles[o.driverId]!.label) : 'sin conexión') : '';
  return (
    <>
      <tr className={manual ? 'order manual' : 'order'}>
        <td>{o.scheduledAt ? whenLabel(o.scheduledAt, now) : hhmm(o.createdAt)}</td>
        <td className="num">{waitLabel(o.createdAt, now)}</td>
        <td>{o.phone ?? ''}</td>
        <td><strong>{o.address}</strong>{o.priority && <span className="prio">PRIORIDAD</span>}{(o.destination || o.fare != null) && <div className="dest">→ {[o.destination, money(o.fare)].filter(Boolean).join(' · ')}</div>}</td>
        <td className="obs" title={o.observation ?? ''}>{o.observation ?? ''}</td>
        {!manual && <><td>{movil}</td><td>{km(o.distanceM)}</td><td>{o.startedAt ? hhmm(o.startedAt) : ''}</td></>}
        <td>{o.createdByName ?? ''}</td>
        {!manual && <td>{STATUS[o.status]}</td>}
        <td className="acts">
          {manual && <button className="go" aria-expanded={panel === 'assign'} onClick={() => open('assign')}>Asignar</button>}
          <button className="ghost" aria-label="Historial" title="Historial" aria-expanded={panel === 'history'} onClick={() => open('history')}><Icon name="history" /></button>
          <button className="ghost" aria-label="Cancelar" title="Cancelar pedido" aria-expanded={panel === 'cancel'} onClick={() => open('cancel')}><Icon name="close" /></button>
        </td>
      </tr>
      {(panel || error) && (
        <tr className="detail" ref={detail}><td colSpan={manual ? 7 : 11}>
          {panel === 'assign' && cands && (
            <div>
              {cands.degraded && <p>ETA aproximada</p>}
              {cands.candidates.length === 0 && <p>{noCandidates(cands.excluded, o.filters)}</p>}
              {cands.candidates.map((c) => (
                <button key={c.driverId} onClick={() => void run(async () => { await api('POST', `/orders/${o.id}/assign`, { driverId: c.driverId }); setPanel(null); })}>
                  {c.label} · {c.etaSec === null ? 'sin ETA' : c.etaSec < 60 ? '<1 min' : `${Math.round(c.etaSec / 60)} min`}
                </button>
              ))}
            </div>
          )}
          {panel === 'cancel' && (
            <div>
              <label>Motivo <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
              <button onClick={cancel}>Confirmar cancelación</button>
            </div>
          )}
          {panel === 'history' && <ul>{events.map((e, i) => <li key={i}>{hhmmss(e.at)} {EVENT[e.event.type] ?? e.event.type} ({actor(e.actor)})</li>)}</ul>}
          {error && <p className="error" role="alert">{error}</p>}
        </td></tr>
      )}
    </>
  );
}

function Table({ orders, live, now, manual }: { orders: O[]; live: Live; now: Date; manual: boolean }) {
  if (!orders.length) return <p className="empty">{manual ? 'Nada para despachar a mano' : 'Sin viajes activos'}</p>;
  return (
    <div className="table-wrap">
      <table className="orders">
        <thead><tr><th>Hora</th><th>Demora</th><th>Teléfono</th><th>Dirección</th><th title="Observación">Obs.</th>{!manual && <><th>Móvil</th><th>Distancia</th><th>Salida</th></>}<th>Operador</th>{!manual && <th>Estado</th>}<th /></tr></thead>
        <tbody>{orders.map((o) => <Row key={o.id} o={o} live={live} now={now} manual={manual} />)}</tbody>
      </table>
    </div>
  );
}

export function Orders({ live, now }: { live: Live; now: Date }) {
  const [silencedUntil, setSilencedUntil] = useState(0);
  const all = Object.values(live.orders);
  const manual = all.filter((o) => o.status === 'manual').sort((a, b) => Number(b.priority) - Number(a.priority) || a.createdAt.localeCompare(b.createdAt));
  const active = all.filter((o) => o.status !== 'manual').sort((a, b) => Number(b.priority) - Number(a.priority) || a.createdAt.localeCompare(b.createdAt));
  const alarm = manual.length > 0;

  useEffect(() => {
    if (!alarm) return;
    const t = setInterval(() => { if (Date.now() >= silencedUntil) beep(); }, 5000);
    return () => clearInterval(t);
  }, [alarm, silencedUntil]);

  return (
    <section className="orders-pane">
      <div className="block">
      <div className="head">
        {/* key: el punto late unos segundos cada vez que cambia la cantidad, y después queda fijo */}
        <h2 className={alarm ? 'alarma' : undefined}>{alarm && <i key={manual.length} aria-hidden="true" />}Despacho manual</h2>
        <span>Pendientes: {manual.length}</span>
        {alarm && <button onClick={() => setSilencedUntil(Date.now() + 120_000)}>Silenciar 2 min</button>}
      </div>
      <Table orders={manual} live={live} now={now} manual />
      </div>
      <div className="block">
      <div className="head"><h2>Activos</h2><span>Total: {active.length}</span></div>
      <Table orders={active} live={live} now={now} manual={false} />
      </div>
    </section>
  );
}
