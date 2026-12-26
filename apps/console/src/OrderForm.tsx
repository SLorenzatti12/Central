import { useEffect, useRef, useState } from 'react';
import type { LatLon } from '@central/core';
import { ApiError, Offline, api, errorText } from './api';
import { km, money } from './time';
import type { PickRequest } from './Admin';
import { Icon } from './icons';

export const FILTERS = [
  ['transfer', 'Transferencia'], ['trunk', 'Baúl'], ['vip', 'VIP'], ['female_driver', 'Chofer mujer'], ['ac', 'Aire acondicionado'],
  ['debit', 'Débito'], ['no_gnc', 'Sin GNC'], ['wheelchair', 'Silla de ruedas'], ['tickets', 'Emite ticket'],
] as const;
const PAYMENTS = [['cash', 'Efectivo'], ['transfer', 'Transferencia'], ['debit', 'Débito'], ['qr', 'QR'], ['company', 'Cuenta empresa'], ['art', 'ART']] as const;
const CHANNELS = [['in_person', 'Presencial'], ['whatsapp', 'WhatsApp'], ['phone', 'Teléfono'], ['other', 'Otro']] as const;
const OUTBOX = 'central.outbox';

type Geo = { label: string; pickup: LatLon };
type Found = Geo[] | 'busy' | 'failed' | null; // null = lista cerrada
type Body = { id: string; address: string; pickup: LatLon; observation?: string; filters: string[]; payment: string; prepaid: boolean; channel: string; phone?: string; scheduledAt?: string; priority?: boolean; destination?: string; dropoff?: LatLon };
type Quote = { fare: number | null; distanceM: number | null };

const readOutbox = (): Body[] => JSON.parse(localStorage.getItem(OUTBOX) ?? '[]');
const writeOutbox = (b: Body[]) => localStorage.setItem(OUTBOX, JSON.stringify(b));
/** Pedidos guardados en esta computadora, todavía sin mandar. */
export const savedOrders = () => readOutbox().length;
/** Rechazo definitivo: el pedido está mal y reintentar no sirve. Sin red, 401, 408, 429 o 5xx se conserva. */
const refused = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
const errText = errorText;

const MAX_QTY = 5;
// un id por posible móvil: reintentar tras un fallo parcial no duplica pedidos
const empty = () => ({ ids: Array.from({ length: MAX_QTY }, () => crypto.randomUUID()), phone: '', street: '', number: '', note: '', noteRead: '', noteFor: '', priority: false, qty: '1', chosen: null as LatLon | null, observation: '', filters: [] as string[], payment: 'cash', prepaid: false, channel: 'phone', scheduledAt: '', dest: '', destChosen: null as LatLon | null, destMarked: null as LatLon | null });

/** "Mitre 100" → calle y altura, cada una a su campo. */
const splitAddress = (a: string) => { const m = /^(.*\S)\s+(\d+)$/.exec(a); return m ? { street: m[1]!, number: m[2]! } : { street: a, number: '' }; };
// el botón que se tocó desaparece: el foco queda en el campo que se vació
const focusField = (e: React.MouseEvent) => e.currentTarget.closest('.stop')?.querySelector('input')?.focus();

function Results({ found, onPick, number }: { found: Found; onPick: (r: Geo) => void; number?: string }) {
  if (found === null) return null;
  return (
    // sin mousedown: el clic no le saca el foco a la fila, que cerraría la lista antes de elegir
    <div className="pop" aria-live="polite" onMouseDown={(e) => e.preventDefault()}>
      {found === 'busy' ? <p>Buscando…</p>
        : found === 'failed' ? <p>No se pudo buscar. Marcá el punto en el mapa.</p>
        : found.length === 0 ? <p>Sin resultados. Revisá la dirección o marcá el punto en el mapa.</p>
        : found.map((r, i) => <button type="button" key={i} onClick={() => onPick(r)}>{r.label}{number && !splitAddress(r.label).number && <small>sin altura exacta</small>}</button>)}
    </div>
  );
}

export function OrderForm({ pick, onPickRequest, onPickClear, online, onPoint, onPickDropoff, onDropoff }: { pick: LatLon | null; onPickRequest: () => void; onPickClear: () => void; online: boolean; onPoint?: (p: LatLon | null) => void; onPickDropoff?: PickRequest; onDropoff?: (p: LatLon | null) => void }) {
  const [d, setD] = useState(empty);
  const [results, setResults] = useState<Found>(null);
  const [previous, setPrevious] = useState<{ address: string; pickup: LatLon }[]>([]);
  const [msg, setMsg] = useState('');
  const flushing = useRef(false);
  const phoneRef = useRef<HTMLInputElement>(null);
  const searchGen = useRef(0); // una búsqueda lenta no abre su lista sobre el pedido siguiente
  const closeLists = () => { searchGen.current++; setResults(null); setDestResults(null); setPrevious([]); };
  const noteGen = useRef(0); // invalida respuestas de nota viejas (otro teléfono o formulario ya reseteado)
  const set = (p: Partial<ReturnType<typeof empty>>) => setD((x) => ({ ...x, ...p }));
  const point = pick ?? d.chosen;
  const address = `${d.street.trim()} ${d.number.trim()}`.trim();
  const [sending, setSending] = useState(false);
  const [destResults, setDestResults] = useState<Found>(null);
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
            if (e instanceof ApiError && e.status >= 500) continue; // puede ser sólo este: no traba a los de atrás
            if (!refused(e)) return;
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

  async function find(q: string, show: (f: Found) => void) {
    const gen = ++searchGen.current;
    show('busy');
    const found = await api<Geo[]>('GET', `/geocode?q=${encodeURIComponent(q)}`).catch(() => 'failed' as const);
    if (gen === searchGen.current) show(found);
  }
  const search = () => void find(address, setResults);
  const searchDest = () => void find(d.dest.trim(), setDestResults);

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

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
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
          if (refused(err)) return setMsg(`Se cargaron ${i} de ${qty}: ${errText(err)}`);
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
    closeLists();
    onPickClear();
    // listo para el próximo llamado, salvo que ya esté trabajando en otro lado
    if (document.activeElement === document.body || form.contains(document.activeElement)) phoneRef.current?.focus();
  }

  const hint = !address ? 'Escribí la dirección de origen'
    : !point ? 'Buscá o marcá el origen en el mapa'
    : d.dest.trim() && !dropoff ? 'Buscá o marcá el destino para calcular el importe'
    : 'Sin destino: se carga sin importe';
  // Enter en una dirección sin ubicar busca; ya ubicada, carga el pedido como siempre
  const enter = (needed: boolean, go: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || !needed) return;
    e.preventDefault();
    go();
  };
  // al salir de la fila se cierra su lista, para no tapar lo que sigue
  const leave = (close: () => void) => (e: React.FocusEvent) => { if (!e.currentTarget.contains(e.relatedTarget)) close(); };

  return (
    <form className="order-form" aria-label="Cargar pedido" autoComplete="off" onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') closeLists(); }}>
      <div className="phone">
        <label className="field"><span>Teléfono</span><input ref={phoneRef} inputMode="tel" value={d.phone} onChange={(e) => {
          const phone = e.target.value;
          if (phone.replace(/\D/g, '') === d.noteFor) return set({ phone });
          noteGen.current++;
          set({ phone, note: '', noteRead: '', noteFor: '' });
        }} onBlur={suggest} /></label>
        {previous.length > 0 && (
          <div className="pop">
            <p>Direcciones anteriores</p>
            {previous.map((p, i) => (
              <button type="button" key={i} onClick={() => { set({ ...splitAddress(p.address), chosen: p.pickup }); onPickClear(); setPrevious([]); }}>{p.address}</button>
            ))}
          </div>
        )}
      </div>

      <div className="route">
        <div className={point ? 'stop from set' : 'stop from'} onBlur={leave(() => setResults(null))}>
          <div className="field-box">
            <label className="field"><span>Calle</span><input value={d.street} onChange={(e) => { set({ street: e.target.value, chosen: null }); setResults(null); setPrevious([]); }} onKeyDown={enter(!point && !!address, search)} /></label>
            {point && <p className="tag">Punto marcado</p>}
            {(address || point) && <button type="button" className="clear" aria-label="Quitar origen" title="Quitar origen" onClick={(e) => { focusField(e); set({ street: '', number: '', chosen: null }); setResults(null); onPickClear(); }}><Icon name="close" /></button>}
          </div>
          <label className="field num"><span>Número</span><input inputMode="numeric" value={d.number} onChange={(e) => { set({ number: e.target.value, chosen: null }); setResults(null); }} onKeyDown={enter(!point && !!address, search)} /></label>
          <button type="button" className="tool" aria-label="Buscar" title="Buscar la dirección" onClick={search}><Icon name="search" /><span>Buscar</span></button>
          <button type="button" className="tool" aria-label="Marcar en el mapa" title="Marcar en el mapa" onClick={onPickRequest}><Icon name="pin" /><span>En el mapa</span></button>
          <Results found={results} number={d.number.trim()} onPick={(r) => { const a = splitAddress(r.label); set({ street: a.street, number: a.number || d.number, chosen: r.pickup }); onPickClear(); setResults(null); }} />
        </div>
        <div className={dropoff ? 'stop to set' : 'stop to'} onBlur={leave(() => setDestResults(null))}>
          <div className="field-box">
            <label className="field"><span>Destino (si lo dice)</span><input value={d.dest} maxLength={300} onChange={(e) => { set({ dest: e.target.value, destChosen: null }); setDestResults(null); }} onKeyDown={enter(!dropoff && !!d.dest.trim(), searchDest)} /></label>
            {(d.dest || dropoff) && <button type="button" className="clear" aria-label="Quitar destino" title="Quitar destino" onClick={(e) => { focusField(e); set({ dest: '', destChosen: null, destMarked: null }); setDestResults(null); }}><Icon name="close" /></button>}
          </div>
          <button type="button" className="tool" aria-label="Buscar destino" title="Buscar el destino" onClick={searchDest} disabled={!d.dest.trim()}><Icon name="search" /><span>Buscar</span></button>
          <button type="button" className="tool" aria-label="Marcar destino en el mapa" title="Marcar destino en el mapa" onClick={() => onPickDropoff?.((p) => { set({ destMarked: p }); return false; })}><Icon name="pin" /><span>En el mapa</span></button>
          <Results found={destResults} onPick={(r) => { set({ dest: r.label.slice(0, 300), destChosen: r.pickup, destMarked: null }); setDestResults(null); }} />
        </div>
      </div>

      {/* se ve debajo del teléfono, pero Tab va primero a la dirección */}
      <label className="field note"><span>Nota fija del cliente</span><input value={d.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} /></label>
      <label className="field obs-field"><span>Observación</span><input value={d.observation} onChange={(e) => set({ observation: e.target.value })} /></label>
      <label className="field"><span>Pago</span><select value={d.payment} onChange={(e) => set({ payment: e.target.value })}>{PAYMENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="field"><span>Canal</span><select value={d.channel} onChange={(e) => set({ channel: e.target.value })}>{CHANNELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="field"><span>Cantidad de móviles</span><input type="number" min={1} max={MAX_QTY} value={d.qty} onChange={(e) => set({ qty: e.target.value })} onBlur={() => set({ qty: String(Math.min(MAX_QTY, Math.max(1, Math.trunc(Number(d.qty)) || 1))) })} /></label>
      <label className="field"><span>Programar</span><input type="datetime-local" className={d.scheduledAt ? undefined : 'blank'} value={d.scheduledAt} onChange={(e) => set({ scheduledAt: e.target.value })} /></label>

      <div className="chips">
        <label className="chip urgent"><input type="checkbox" checked={d.priority} onChange={(e) => set({ priority: e.target.checked })} />Prioridad</label>
        <label className="chip"><input type="checkbox" checked={d.prepaid} onChange={(e) => set({ prepaid: e.target.checked })} />Cobrado por adelantado</label>
        <fieldset>
          <legend>Filtros</legend>
          {FILTERS.map(([v, l]) => (
            <label key={v} className="chip"><input type="checkbox" checked={d.filters.includes(v)} onChange={(e) => set({ filters: e.target.checked ? [...d.filters, v] : d.filters.filter((f) => f !== v) })} />{l}</label>
          ))}
        </fieldset>
      </div>

      <div className="meter">
        <div className="meter-read">
          {point && dropoff
            ? <p className="fare" aria-live="polite">{!quote ? 'Calculando importe…' : quote.fare === null ? 'Importe sin calcular' : <><strong>{money(quote.fare)}</strong><span>Importe estimado, {km(quote.distanceM)}</span></>}</p>
            : <p className="hint">{hint}</p>}
          {msg && <p role="status">{msg}</p>}
        </div>
        <button type="submit" disabled={!address || !point || sending}>Cargar pedido</button>
      </div>
    </form>
  );
}
