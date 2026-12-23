import { useEffect, useRef, useState } from 'react';
import type { LatLon } from '@central/core';
import { ApiError, api, errorText } from './api';
import { FILTERS } from './OrderForm';

type Driver = { id: string; username: string; name: string; attrs: string[]; vehicleIds: string[]; active: boolean };
type Vehicle = { id: string; plate: string; label: string; attrs: string[]; active: boolean };
type Place = { id: string; name: string; address: string; lat: number; lon: number };
type Config = Record<string, number> & { centralZone: LatLon[] };
// el servidor acepta estos atributos por entidad (admin.ts)
const DRIVER_ATTRS = ['female_driver', 'transfer', 'debit', 'tickets'];
const VEHICLE_ATTRS = ['trunk', 'vip', 'ac', 'no_gnc', 'wheelchair'];
const PARAMS = [
  ['offerTimeoutSec', 'Segundos de oferta'], ['scheduledLeadMin', 'Minutos de anticipación de programados'],
  ['signalLostAfterSec', 'Segundos hasta sin señal'], ['autoSanctionThreshold', 'Umbral de sanción automática'],
  ['autoSanctionWindowMin', 'Ventana de sanción automática (min)'], ['autoSanctionDurationMin', 'Duración de sanción automática (min)'],
  ['fareBase', 'Bajada de bandera ($)'], ['fareBlock', 'Precio por cuadra ($)'], ['farePartialPct', 'Cuadra empezada (% de una cuadra)'],
] as const;

export type PickRequest = (handler: (p: LatLon) => boolean) => void; // el handler devuelve true para seguir marcando

const adminError = (e: unknown) => (e instanceof ApiError && e.status === 409 ? 'Ya existe' : errorText(e));
const toggle = (l: string[], v: string, on: boolean) => (on ? [...l, v] : l.filter((x) => x !== v));

function Checks({ options, value, onChange }: { options: [string, string][]; value: string[]; onChange: (v: string[]) => void }) {
  return <>{options.map(([v, l]) => (
    <label key={v}><input type="checkbox" checked={value.includes(v)} onChange={(e) => onChange(toggle(value, v, e.target.checked))} /> {l}</label>
  ))}</>;
}
const attrOptions = (allowed: string[]) => FILTERS.filter(([v]) => allowed.includes(v)).map(([v, l]) => [v, l] as [string, string]);

function Drivers({ vehicles }: { vehicles: Vehicle[] }) {
  const blank = { id: '', username: '', name: '', password: '', attrs: [] as string[], vehicleIds: [] as string[], active: true };
  const [list, setList] = useState<Driver[]>([]);
  const [d, setD] = useState(blank);
  const [msg, setMsg] = useState('');
  const load = () => api<Driver[]>('GET', '/admin/drivers').then(setList).catch((e) => setMsg(errorText(e)));
  useEffect(() => { void load(); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { id, password, ...rest } = d;
    try {
      if (id) await api('PUT', `/admin/drivers/${id}`, { ...rest, ...(password && { password }) });
      else await api('POST', '/admin/drivers', { ...rest, password });
      setD(blank);
      setMsg('Guardado');
      await load();
    } catch (err) { setMsg(adminError(err)); }
  }

  return (
    <section>
      <h3>Choferes</h3>
      <ul>{list.map((x) => (
        <li key={x.id}><button type="button" onClick={() => { setD({ ...x, password: '' }); setMsg(''); }}>{x.name}{x.active ? '' : ' (inactivo)'}</button></li>
      ))}</ul>
      <form onSubmit={save}>
        <label>Usuario <input value={d.username} onChange={(e) => setD({ ...d, username: e.target.value })} /></label>
        <label>Nombre <input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <label>{d.id ? 'Nueva contraseña' : 'Contraseña'} <input type="password" value={d.password} onChange={(e) => setD({ ...d, password: e.target.value })} /></label>
        <fieldset><legend>Atributos del chofer</legend>
          <Checks options={attrOptions(DRIVER_ATTRS)} value={d.attrs} onChange={(attrs) => setD({ ...d, attrs })} />
        </fieldset>
        <fieldset><legend>Autos habilitados</legend>
          <Checks options={vehicles.map((v) => [v.id, `${v.label} (${v.plate})`])} value={d.vehicleIds} onChange={(vehicleIds) => setD({ ...d, vehicleIds })} />
        </fieldset>
        <label><input type="checkbox" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} /> Chofer activo</label>
        <button type="submit" disabled={!d.username || !d.name || (!d.id && !d.password)}>Guardar chofer</button>
        {d.id && <button type="button" onClick={() => setD(blank)}>Nuevo chofer</button>}
        {msg && <p role="status">{msg}</p>}
      </form>
    </section>
  );
}

function Vehicles({ list, reload }: { list: Vehicle[]; reload: () => void }) {
  const blank = { id: '', plate: '', label: '', attrs: [] as string[], active: true };
  const [v, setV] = useState(blank);
  const [msg, setMsg] = useState('');

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { id, ...rest } = v;
    try {
      if (id) await api('PUT', `/admin/vehicles/${id}`, rest);
      else await api('POST', '/admin/vehicles', rest);
      setV(blank);
      setMsg('Guardado');
      reload();
    } catch (err) { setMsg(adminError(err)); }
  }

  return (
    <section>
      <h3>Autos</h3>
      <ul>{list.map((x) => (
        <li key={x.id}><button type="button" onClick={() => { setV(x); setMsg(''); }}>{x.label} ({x.plate}){x.active ? '' : ' (inactivo)'}</button></li>
      ))}</ul>
      <form onSubmit={save}>
        <label>Patente <input value={v.plate} onChange={(e) => setV({ ...v, plate: e.target.value })} /></label>
        <label>Etiqueta <input value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} /></label>
        <fieldset><legend>Atributos del auto</legend>
          <Checks options={attrOptions(VEHICLE_ATTRS)} value={v.attrs} onChange={(attrs) => setV({ ...v, attrs })} />
        </fieldset>
        <label><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Auto activo</label>
        <button type="submit" disabled={!v.plate || !v.label}>Guardar auto</button>
        {v.id && <button type="button" onClick={() => setV(blank)}>Nuevo auto</button>}
        {msg && <p role="status">{msg}</p>}
      </form>
    </section>
  );
}

function Places({ onPickRequest }: { onPickRequest: PickRequest }) {
  const blank = { id: '', name: '', address: '', lat: null as number | null, lon: null as number | null };
  const [list, setList] = useState<Place[]>([]);
  const [p, setP] = useState(blank);
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const load = (query = q) => api<Place[]>('GET', `/places?q=${encodeURIComponent(query)}`).then(setList).catch((e) => setMsg(errorText(e)));
  useEffect(() => { void load(); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { id, ...rest } = p;
    try {
      if (id) await api('PUT', `/admin/places/${id}`, rest);
      else await api('POST', '/admin/places', rest);
      setP(blank);
      setMsg('Guardado');
      await load();
    } catch (err) { setMsg(adminError(err)); }
  }
  async function remove() {
    if (!window.confirm(`¿Eliminar ${p.name}?`)) return;
    try {
      await api('DELETE', `/admin/places/${p.id}`);
      setP(blank);
      await load();
    } catch (err) { setMsg(adminError(err)); }
  }

  return (
    <section>
      <h3>Lugares</h3>
      <label>Buscar lugar <input value={q} onChange={(e) => { setQ(e.target.value); void load(e.target.value); }} /></label>
      <ul>{list.map((x) => <li key={x.id}><button type="button" onClick={() => { setP(x); setMsg(''); }}>{x.name}</button></li>)}</ul>
      <form onSubmit={save}>
        <label>Nombre del lugar <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></label>
        <label>Dirección del lugar <input value={p.address} onChange={(e) => setP({ ...p, address: e.target.value })} /></label>
        <button type="button" onClick={() => onPickRequest((pt) => { setP((x) => ({ ...x, lat: pt.lat, lon: pt.lon })); return false; })}>Marcar punto</button>
        {p.lat !== null && <p>Punto marcado</p>}
        <button type="submit" disabled={!p.name || !p.address || p.lat === null}>Guardar lugar</button>
        {p.id && <button type="button" onClick={remove}>Eliminar lugar</button>}
        {p.id && <button type="button" onClick={() => setP(blank)}>Nuevo lugar</button>}
        {msg && <p role="status">{msg}</p>}
      </form>
    </section>
  );
}

function Params({ onPickRequest }: { onPickRequest: PickRequest }) {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [zone, setZone] = useState<LatLon[]>([]);
  const [msg, setMsg] = useState('');
  const apply = (c: Config) => { setCfg(c); setVals(Object.fromEntries(PARAMS.map(([k]) => [k, String(c[k])]))); setZone([]); };
  useEffect(() => { api<Config>('GET', '/admin/config').then(apply).catch((e) => setMsg(errorText(e))); }, []);
  const pts = useRef<LatLon[]>([]);

  function markZone() {
    pts.current = [];
    setZone([]);
    onPickRequest((pt) => {
      pts.current = [...pts.current, pt];
      setZone(pts.current);
      return pts.current.length < 4;
    });
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!cfg) return;
    const body: Record<string, unknown> = {};
    for (const [k] of PARAMS) if (vals[k] !== String(cfg[k])) body[k] = vals[k].trim() === '' ? NaN : Number(vals[k]);
    if (Object.values(body).some((n) => !Number.isInteger(n))) return setMsg('Valor inválido');
    if (zone.length === 4) body.centralZone = zone;
    if (!Object.keys(body).length) return setMsg('Sin cambios');
    try {
      apply(await api<Config>('PUT', '/admin/config', body));
      setMsg('Guardado');
    } catch (err) { setMsg(errorText(err)); }
  }

  if (!cfg) return <section><h3>Parámetros</h3>{msg && <p role="status">{msg}</p>}</section>;
  return (
    <section>
      <h3>Parámetros</h3>
      <form onSubmit={save}>
        {PARAMS.map(([k, l]) => (
          <label key={k}>{l} <input type="number" value={vals[k] ?? ''} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} /></label>
        ))}
        <button type="button" onClick={markZone}>Marcar zona</button>
        <p>{zone.length ? `Zona nueva: ${zone.length}/4 puntos` : `Zona actual: ${cfg.centralZone.length} puntos`}</p>
        <button type="submit">Guardar parámetros</button>
        {msg && <p role="status">{msg}</p>}
      </form>
    </section>
  );
}

export function Admin({ onPickRequest }: { onPickRequest: PickRequest }) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const reload = () => { void api<Vehicle[]>('GET', '/admin/vehicles').then(setVehicles).catch(() => {}); };
  useEffect(reload, []);
  return (
    <div className="admin">
      <Drivers vehicles={vehicles} />
      <Vehicles list={vehicles} reload={reload} />
      <Places onPickRequest={onPickRequest} />
      <Params onPickRequest={onPickRequest} />
    </div>
  );
}
