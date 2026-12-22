import { useEffect, useRef, useState } from 'react';
import type { LatLon } from '@central/core';
import { ApiError, Offline, api, errorText } from './api';

export const FILTERS = [
  ['transfer', 'Transferencia'], ['trunk', 'Baúl'], ['vip', 'VIP'], ['female_driver', 'Chofer mujer'], ['ac', 'Aire acondicionado'],
  ['debit', 'Débito'], ['no_gnc', 'Sin GNC'], ['wheelchair', 'Silla de ruedas'], ['tickets', 'Emite ticket'],
] as const;
const PAYMENTS = [['cash', 'Efectivo'], ['transfer', 'Transferencia'], ['debit', 'Débito'], ['qr', 'QR'], ['company', 'Cuenta empresa'], ['art', 'ART']] as const;
const CHANNELS = [['in_person', 'Presencial'], ['whatsapp', 'WhatsApp'], ['phone', 'Teléfono'], ['other', 'Otro']] as const;
const OUTBOX = 'central.outbox';

type Geo = { label: string; pickup: LatLon };
type Body = { id: string; address: string; pickup: LatLon; observation?: string; filters: string[]; payment: string; prepaid: boolean; channel: string; phone?: string; scheduledAt?: string };

const readOutbox = (): Body[] => JSON.parse(localStorage.getItem(OUTBOX) ?? '[]');
const writeOutbox = (b: Body[]) => localStorage.setItem(OUTBOX, JSON.stringify(b));
const errText = errorText;

const empty = () => ({ id: crypto.randomUUID(), phone: '', address: '', chosen: null as LatLon | null, observation: '', filters: [] as string[], payment: 'cash', prepaid: false, channel: 'phone', scheduledAt: '' });

export function OrderForm({ pick, onPickRequest, onPickClear, online, onPoint }: { pick: LatLon | null; onPickRequest: () => void; onPickClear: () => void; online: boolean; onPoint?: (p: LatLon | null) => void }) {
  const [d, setD] = useState(empty);
  const [results, setResults] = useState<Geo[]>([]);
  const [previous, setPrevious] = useState<{ address: string; pickup: LatLon }[]>([]);
  const [msg, setMsg] = useState('');
  const flushing = useRef(false);
  const set = (p: Partial<ReturnType<typeof empty>>) => setD((x) => ({ ...x, ...p }));
  const point = pick ?? d.chosen;
  const [sending, setSending] = useState(false);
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
    setResults(await api<Geo[]>('GET', `/geocode?q=${encodeURIComponent(d.address)}`).catch(() => []));
  }

  async function suggest() {
    const digits = d.phone.replace(/\D/g, '');
    if (digits.length >= 6) setPrevious(await api<typeof previous>('GET', `/suggest/phone/${digits}`).catch(() => []));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!point || sending) return;
    const body: Body = {
      id: d.id, address: d.address, pickup: point, filters: d.filters, payment: d.payment, prepaid: d.prepaid, channel: d.channel,
      ...(d.observation && { observation: d.observation }),
      ...(d.phone && { phone: d.phone }),
      ...(d.scheduledAt && { scheduledAt: new Date(d.scheduledAt).toISOString() }), // datetime-local es hora local
    };
    setMsg('');
    setSending(true);
    try {
      if (!online) throw new Offline();
      await api('POST', '/orders', body);
      setMsg('Pedido cargado');
    } catch (err) {
      if (!(err instanceof Offline)) return setMsg(errText(err));
      writeOutbox([...readOutbox(), body]);
      setMsg('Sin conexión: se enviará al volver');
    } finally {
      setSending(false);
    }
    setD(empty());
    setResults([]);
    setPrevious([]);
    onPickClear();
  }

  return (
    <form className="order-form" onSubmit={submit}>
      <h2>Cargar pedido</h2>
      <label>Teléfono <input value={d.phone} onChange={(e) => set({ phone: e.target.value })} onBlur={suggest} /></label>
      {previous.length > 0 && (
        <div>
          <p>Direcciones anteriores</p>
          {previous.map((p, i) => (
            <button type="button" key={i} onClick={() => { set({ address: p.address, chosen: p.pickup }); onPickClear(); setPrevious([]); }}>{p.address}</button>
          ))}
        </div>
      )}
      <div className="row">
        <label>Dirección <input value={d.address} onChange={(e) => set({ address: e.target.value, chosen: null })} /></label>
        <button type="button" onClick={search}>Buscar</button>
        <button type="button" onClick={onPickRequest}>Marcar en el mapa</button>
      </div>
      {results.map((r, i) => (
        <button type="button" key={i} onClick={() => { set({ address: r.label, chosen: r.pickup }); onPickClear(); setResults([]); }}>{r.label}</button>
      ))}
      {point && <p>Punto marcado</p>}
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
      <label>Programar <input type="datetime-local" value={d.scheduledAt} onChange={(e) => set({ scheduledAt: e.target.value })} /></label>
      <button type="submit" disabled={!d.address || !point || sending}>Cargar pedido</button>
      {msg && <p role="status">{msg}</p>}
    </form>
  );
}
