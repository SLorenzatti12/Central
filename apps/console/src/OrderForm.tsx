import { useEffect, useRef, useState } from 'react';
import type { LatLon } from '@central/core';
import { ApiError, Offline, api, errorText } from './api';
import { km, money } from './time';
import type { PickRequest } from './Admin';

export const FILTERS = [
  ['transfer', 'Transferencia'], ['trunk', 'Baúl'], ['vip', 'VIP'], ['female_driver', 'Chofer mujer'], ['ac', 'Aire acondicionado'],
  ['debit', 'Débito'], ['no_gnc', 'Sin GNC'], ['wheelchair', 'Silla de ruedas'], ['tickets', 'Emite ticket'],
] as const;
const PAYMENTS = [['cash', 'Efectivo'], ['transfer', 'Transferencia'], ['debit', 'Débito'], ['qr', 'QR'], ['company', 'Cuenta empresa'], ['art', 'ART']] as const;
const CHANNELS = [['in_person', 'Presencial'], ['whatsapp', 'WhatsApp'], ['phone', 'Teléfono'], ['other', 'Otro']] as const;
const OUTBOX = 'central.outbox';

type Geo = { label: string; pickup: LatLon };
type Body = { id: string; address: string; pickup: LatLon; observation?: string; filters: string[]; payment: string; prepaid: boolean; channel: string; phone?: string; scheduledAt?: string; priority?: boolean; destination?: string; dropoff?: LatLon };
type Quote = { fare: number | null; distanceM: number | null };

const readOutbox = (): Body[] => JSON.parse(localStorage.getItem(OUTBOX) ?? '[]');
const writeOutbox = (b: Body[]) => localStorage.setItem(OUTBOX, JSON.stringify(b));
const errText = errorText;

const MAX_QTY = 5;
// un id por posible móvil: reintentar tras un fallo parcial no duplica pedidos
const empty = () => ({ ids: Array.from({ length: MAX_QTY }, () => crypto.randomUUID()), phone: '', street: '', number: '', note: '', noteRead: '', noteFor: '', priority: false, qty: '1', chosen: null as LatLon | null, observation: '', filters: [] as string[], payment: 'cash', prepaid: false, channel: 'phone', scheduledAt: '', dest: '', destChosen: null as LatLon | null, destMarked: null as LatLon | null });

export function OrderForm({ pick, onPickRequest, onPickClear, online, onPoint, onPickDropoff, onDropoff }: { pick: LatLon | null; onPickRequest: () => void; onPickClear: () => void; online: boolean; onPoint?: (p: LatLon | null) => void; onPickDropoff?: PickRequest; onDropoff?: (p: LatLon | null) => void }) {
  const [d, setD] = useState(empty);
  const [results, setResults] = useState<Geo[]>([]);
  const [previous, setPrevious] = useState<{ address: string; pickup: LatLon }[]>([]);
  const [msg, setMsg] = useState('');
  const flushing = useRef(false);
  const noteGen = useRef(0); // invalida respuestas de nota viejas (otro teléfono o formulario ya reseteado)
  const set = (p: Partial<ReturnType<typeof empty>>) => setD((x) => ({ ...x, ...p }));
  const point = pick ?? d.chosen;
  const address = `${d.street.trim()} ${d.number.trim()}`.trim();
  const [sending, setSending] = useState(false);
  const [destResults, setDestResults] = useState<Geo[]>([]);
  const dropoff = d.destMarked ?? d.destChosen;
  const [quote, setQuote] = useState<Quote | null>(null); // null = calculando
  useEffect(() => onDropoff?.(dropoff), [dropoff, onDropoff]);
  useEffect(() => {
    if (!point || !dropoff) return;
    let stale = false;
    setQuote(null);
    api<Quote>('POST', '/fare', { pickup: point, dropoff }).catch(() => ({ fare: null, distanceM: null })).then((q) => { if (!stale) setQuote(q); });
    return () => { stale = true; };
  }, [point, dropoff, online]);
  useEffect(() => onPoint?.(point), [point, onPoint]);

  useEffect(() => {
    if (!online) return;
    const flush = async () => {
      if (flushing.current) return;
      flushing.current = true;
      try {
        for (const b of readOutbox()) {
          try {
            await api('POST', '/orders', b);
            setMsg('Pedido cargado');
          } catch (e) {
            // sólo un rechazo definitivo descarta; Offline, 401, 5xx, 408 y 429 conservan el pedido
            const s = e instanceof ApiError ? e.status : 0;
            if (!(s >= 400 && s < 500 && ![401, 408, 429].includes(s))) return;
            setMsg(`No se pudo cargar el pedido "${b.address}": ${errText(e)}`);
          }
          writeOutbox(readOutbox().filter((x) => x.id !== b.id));
        }
      } finally {
        flushing.current = false;
      }
    };
    void flush();
    const t = setInterval(() => void flush(), 5000); // el WS puede decir online con la red caída
    return () => clearInterval(t);
  }, [online]);

  async function search() {
    setResults(await api<Geo[]>('GET', `/geocode?q=${encodeURIComponent(address)}`).catch(() => []));
  }

  async function searchDest() {
    setDestResults(await api<Geo[]>('GET', `/geocode?q=${encodeURIComponent(d.dest.trim())}`).catch(() => []));
  }

  async function suggest() {
    const digits = d.phone.replace(/\D/g, '');
    if (digits.length < 6) return;
    let gen = noteGen.current;
    if (digits !== d.noteFor) { // mismo número: no recarga ni pisa lo que el operador escribió
      gen = ++noteGen.current;
      set({ note: '', noteRead: '', noteFor: digits });
      void api<{ note: string | null }>('GET', `/clients/${digits}/note`).then((r) => {
        if (gen !== noteGen.current) return;
        const n = r?.note ?? '';
        // no pisa lo que el operador ya escribió mientras tanto
        setD((x) => (x.note === x.noteRead && x.phone.replace(/\D/g, '') === digits ? { ...x, note: n, noteRead: n } : x));
      }, () => {});
    }
    const prev = await api<typeof previous>('GET', `/suggest/phone/${digits}`).catch(() => []);
    if (gen === noteGen.current) setPrevious(prev);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!point || sending) return;
    const digits = d.phone.replace(/\D/g, '');
    // la nota sólo vale para el teléfono con que se leyó; con teléfono corto no se leyó nada, lo escrito es de este pedido
    const mine = d.noteFor === digits || digits.length < 6;
    const note = mine ? d.note.trim() : '';
    const qty = Math.min(MAX_QTY, Math.max(1, Math.trunc(Number(d.qty)) || 1));
    const mk = (i: number): Body => {
      const observation = [note, d.observation, qty > 1 ? `(móvil ${i + 1} de ${qty})` : ''].filter(Boolean).join(' · ');
      return {
        id: d.ids[i]!, address, pickup: point, filters: d.filters, payment: d.payment, prepaid: d.prepaid, channel: d.channel,
        ...(d.dest.trim() && { destination: d.dest.trim() }),
        ...(dropoff && { dropoff }),
        ...(d.priority && { priority: true }),
        ...(observation && { observation }),
        ...(d.phone && { phone: d.phone }),
        ...(d.scheduledAt && { scheduledAt: new Date(d.scheduledAt).toISOString() }), // datetime-local es hora local
      };
    };
    const bodies = Array.from({ length: qty }, (_, i) => mk(i));
    setMsg('');
    setSending(true);
    try {
      // offline la nota no se encola: igual viaja en la observación
      if (online && digits.length >= 6 && mine && note !== d.noteRead.trim()) await api('PUT', `/clients/${digits}/note`, { note }).catch(() => {});
      for (let i = 0; i < bodies.length; i++) {
        try {
          if (!online) throw new Offline();
          await api('POST', '/orders', bodies[i]);
        } catch (err) {
          if (!(err instanceof Offline)) return setMsg(`Se cargaron ${i} de ${qty}: ${errText(err)}`);
          writeOutbox([...readOutbox(), ...bodies.slice(i)]);
          setMsg('Sin conexión: se enviará al volver');
          break;
        }
        setMsg('Pedido cargado');
      }
    } finally {
      setSending(false);
    }
    noteGen.current++;
    setD(empty());
    setResults([]);
    setDestResults([]);
    setPrevious([]);
    onPickClear();
  }

  return (
    <form className="order-form" onSubmit={submit}>
      <h2>Cargar pedido</h2>
      <label>Teléfono <input value={d.phone} onChange={(e) => {
        const phone = e.target.value;
        if (phone.replace(/\D/g, '') === d.noteFor) return set({ phone });
        noteGen.current++;
        set({ phone, note: '', noteRead: '', noteFor: '' });
      }} onBlur={suggest} /></label>
      {previous.length > 0 && (
        <div>
          <p>Direcciones anteriores</p>
          {previous.map((p, i) => (
            <button type="button" key={i} onClick={() => { const m = /^(.*\S)\s+(\d+)$/.exec(p.address); set({ street: m ? m[1]! : p.address, number: m ? m[2]! : '', chosen: p.pickup }); onPickClear(); setPrevious([]); }}>{p.address}</button>
          ))}
        </div>
      )}
      <div className="row">
        <label>Calle <input value={d.street} onChange={(e) => set({ street: e.target.value, chosen: null })} /></label>
        <label className="num-field">Número <input value={d.number} onChange={(e) => set({ number: e.target.value, chosen: null })} /></label>
        <button type="button" onClick={search}>Buscar</button>
        <button type="button" onClick={onPickRequest}>Marcar en el mapa</button>
      </div>
      {results.map((r, i) => (
        <button type="button" key={i} onClick={() => { set({ street: r.label, number: '', chosen: r.pickup }); onPickClear(); setResults([]); }}>{r.label}</button>
      ))}
      {point && <p>Punto marcado</p>}
      <div className="row">
        <label>Destino <input value={d.dest} maxLength={300} onChange={(e) => set({ dest: e.target.value, destChosen: null })} /></label>
        <button type="button" onClick={searchDest} disabled={!d.dest.trim()}>Buscar destino</button>
        <button type="button" onClick={() => onPickDropoff?.((p) => { set({ destMarked: p }); return false; })}>Marcar destino en el mapa</button>
        {(d.dest || dropoff) && <button type="button" onClick={() => { set({ dest: '', destChosen: null, destMarked: null }); setDestResults([]); }}>Quitar destino</button>}
      </div>
      {destResults.map((r, i) => (
        <button type="button" key={i} onClick={() => { set({ dest: r.label.slice(0, 300), destChosen: r.pickup, destMarked: null }); setDestResults([]); }}>{r.label}</button>
      ))}
      {d.dest.trim() && !dropoff && <p>Buscá o marcá el destino para calcular el importe</p>}
      {point && dropoff && <p className="fare" aria-live="polite">{!quote ? 'Calculando importe…' : quote.fare === null ? 'Importe sin calcular' : <>Importe estimado: <strong>{money(quote.fare)}</strong> · {km(quote.distanceM)}</>}</p>}
      <label>Nota fija del cliente <input value={d.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} /></label>
      <label>Observación <input value={d.observation} onChange={(e) => set({ observation: e.target.value })} /></label>
      <fieldset>
        <legend>Filtros</legend>
        {FILTERS.map(([v, l]) => (
          <label key={v}><input type="checkbox" checked={d.filters.includes(v)} onChange={(e) => set({ filters: e.target.checked ? [...d.filters, v] : d.filters.filter((f) => f !== v) })} /> {l}</label>
        ))}
      </fieldset>
      <div className="row">
      <label>Pago <select value={d.payment} onChange={(e) => set({ payment: e.target.value })}>{PAYMENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label><input type="checkbox" checked={d.prepaid} onChange={(e) => set({ prepaid: e.target.checked })} /> Cobrado por adelantado</label>
      <label>Canal <select value={d.channel} onChange={(e) => set({ channel: e.target.value })}>{CHANNELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      </div>
      <div className="row">
        <label><input type="checkbox" checked={d.priority} onChange={(e) => set({ priority: e.target.checked })} /> Prioridad</label>
        <label>Cantidad de móviles <input type="number" min={1} max={MAX_QTY} value={d.qty} onChange={(e) => set({ qty: e.target.value })} onBlur={() => set({ qty: String(Math.min(MAX_QTY, Math.max(1, Math.trunc(Number(d.qty)) || 1))) })} /></label>
      </div>
      <label>Programar <input type="datetime-local" value={d.scheduledAt} onChange={(e) => set({ scheduledAt: e.target.value })} /></label>
      <button type="submit" disabled={!address || !point || sending}>Cargar pedido</button>
      {msg && <p role="status">{msg}</p>}
    </form>
  );
}
