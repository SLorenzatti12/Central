import { useEffect, useRef, useState } from 'react';
import type { LatLon } from '@central/core';
import { ApiError, api, errorText } from './api';
import { Card } from './Card';
import { Icon } from './icons';
import { FILTERS } from './OrderForm';

type Driver = { id: string; username: string; name: string; attrs: string[]; vehicleIds: string[]; active: boolean };
type Vehicle = { id: string; plate: string; label: string; attrs: string[]; active: boolean };
type Place = { id: string; name: string; address: string; lat: number; lon: number };
type Config = Record<string, number> & { centralZone: LatLon[] };
// el servidor acepta estos atributos por entidad (admin.ts)
const DRIVER_ATTRS = ['female_driver', 'transfer', 'debit', 'tickets'];
const VEHICLE_ATTRS = ['trunk', 'vip', 'ac', 'no_gnc', 'wheelchair'];
const PARAMS = [
  ['Despacho', '', [
    ['offerTimeoutSec', 'Segundos de oferta'], ['scheduledLeadMin', 'Minutos de anticipación de programados'], ['signalLostAfterSec', 'Segundos hasta sin señal'],
  ]],
  ['Sanción automática', 'por rechazar o dejar vencer ofertas', [
    ['autoSanctionThreshold', 'Umbral de sanción automática'], ['autoSanctionWindowMin', 'Ventana de sanción automática (min)'], ['autoSanctionDurationMin', 'Duración de sanción automática (min)'],
  ]],
  ['Tarifa', 'sólo para el estimado: se cobra lo que marca la tickera', [
    ['fareBase', 'Bajada de bandera ($)'], ['fareBlock', 'Precio por cuadra ($)'], ['farePartialPct', 'Cuadra empezada (% de una cuadra)'],
  ]],
] as const;
const PARAM_KEYS = PARAMS.flatMap(([, , fields]) => fields.map(([k]) => k));

export type PickRequest = (handler: (p: LatLon) => boolean) => void; // el handler devuelve true para seguir marcando

const adminError = (e: unknown) => (e instanceof ApiError && e.status === 409 ? 'Ya existe' : errorText(e));
const toggle = (l: string[], v: string, on: boolean) => (on ? [...l, v] : l.filter((x) => x !== v));
const byName = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true }); // Sim 2 antes que Sim 10

/** Carga y, si falla, reintenta: un corte corto del servidor no deja la pantalla con un error viejo. */
function useLoad<T>(path: string, apply: (r: T) => void) {
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let stale = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    api<T>('GET', path).then(
      (r) => { if (!stale) { setFailed(false); apply(r); } },
      () => { if (!stale) { setFailed(true); retry = setTimeout(() => setTurn((n) => n + 1), 3000); } },
    );
    return () => { stale = true; clearTimeout(retry); };
  }, [path, turn]);
  return { failed, reload: () => setTurn((n) => n + 1) };
}

const LoadFailed = () => <p className="error" role="alert">No se pudo cargar. Reintentando…</p>;

function Picks<T extends { id: string }>({ items, label, selected, onPick, create, onNew, empty, failed, children }: {
  items: T[]; label: (x: T) => string; selected: string; onPick: (x: T) => void; create: string; onNew: () => void; empty: string; failed: boolean; children?: React.ReactNode;
}) {
  return (
    <div className="picks">
      <button type="button" className="new" aria-pressed={!selected} onClick={onNew}>{create}</button>
      {children}
      {failed ? <LoadFailed /> : items.length === 0 && <p className="empty">{empty}</p>}
      <ul>{items.map((x) => <li key={x.id}><button type="button" aria-pressed={selected === x.id} onClick={() => onPick(x)}>{label(x)}{'active' in x && !x.active && ' (inactivo)'}</button></li>)}</ul>
    </div>
  );
}

function Checks({ title, options, value, onChange }: { title: string; options: [string, string][]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset>
      <legend>{title}</legend>
      {options.map(([v, l]) => (
        <label key={v} className="chip"><input type="checkbox" checked={value.includes(v)} onChange={(e) => onChange(toggle(value, v, e.target.checked))} />{l}</label>
      ))}
    </fieldset>
  );
}
const attrOptions = (allowed: string[]) => FILTERS.filter(([v]) => allowed.includes(v)).map(([v, l]) => [v, l] as [string, string]);

function Drivers({ vehicles }: { vehicles: Vehicle[] }) {
  const blank = { id: '', username: '', name: '', password: '', attrs: [] as string[], vehicleIds: [] as string[], active: true };
  const [list, setList] = useState<Driver[]>([]);
  const [d, setD] = useState(blank);
  const [msg, setMsg] = useState('');
  const { failed, reload } = useLoad<Driver[]>('/admin/drivers', (r) => setList(r.sort((a, b) => byName(a.name, b.name))));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { id, password, ...rest } = d;
    try {
      if (id) await api('PUT', `/admin/drivers/${id}`, { ...rest, ...(password && { password }) });
      else await api('POST', '/admin/drivers', { ...rest, password });
      setD(blank);
      setMsg('Guardado');
      reload();
    } catch (err) { setMsg(adminError(err)); }
  }

  return (
    <section>
      <Picks items={list} label={(x) => x.name} selected={d.id} onPick={(x) => { setD({ ...x, password: '' }); setMsg(''); }} create="Nuevo chofer" onNew={() => { setD(blank); setMsg(''); }} empty="Todavía no hay choferes" failed={failed} />
      <Card title={d.id ? 'Editar chofer' : 'Nuevo chofer'} action="Guardar chofer" disabled={!d.username || !d.name || (!d.id && !d.password)} hint={d.id ? 'La contraseña vacía no se cambia' : 'Completá usuario, nombre y contraseña'} msg={msg} onEdit={() => setMsg('')} onSubmit={save}>
        <label className="field"><span>Nombre</span><input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <label className="field"><span>Usuario</span><input value={d.username} onChange={(e) => setD({ ...d, username: e.target.value })} /></label>
        <label className="field"><span>{d.id ? 'Nueva contraseña' : 'Contraseña'}</span><input autoComplete="new-password" type="password" value={d.password} onChange={(e) => setD({ ...d, password: e.target.value })} /></label>
        <Checks title="Atributos del chofer" options={attrOptions(DRIVER_ATTRS)} value={d.attrs} onChange={(attrs) => setD({ ...d, attrs })} />
        <Checks title="Autos habilitados" options={vehicles.map((v) => [v.id, `${v.label} (${v.plate})`])} value={d.vehicleIds} onChange={(vehicleIds) => setD({ ...d, vehicleIds })} />
        <Checks title="Estado" options={[['active', 'Chofer activo']]} value={d.active ? ['active'] : []} onChange={(v) => setD({ ...d, active: v.length > 0 })} />
      </Card>
    </section>
  );
}

function Vehicles({ list, failed, reload }: { list: Vehicle[]; failed: boolean; reload: () => void }) {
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
      <Picks items={list} label={(x) => `${x.label} (${x.plate})`} selected={v.id} onPick={(x) => { setV(x); setMsg(''); }} create="Nuevo auto" onNew={() => { setV(blank); setMsg(''); }} empty="Todavía no hay autos" failed={failed} />
      <Card title={v.id ? 'Editar auto' : 'Nuevo auto'} action="Guardar auto" disabled={!v.plate || !v.label} hint={v.plate && v.label ? '' : 'Completá etiqueta y patente'} msg={msg} onEdit={() => setMsg('')} onSubmit={save}>
        <label className="field"><span>Etiqueta</span><input value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} /></label>
        <label className="field"><span>Patente</span><input value={v.plate} onChange={(e) => setV({ ...v, plate: e.target.value })} /></label>
        <Checks title="Atributos del auto" options={attrOptions(VEHICLE_ATTRS)} value={v.attrs} onChange={(attrs) => setV({ ...v, attrs })} />
        <Checks title="Estado" options={[['active', 'Auto activo']]} value={v.active ? ['active'] : []} onChange={(x) => setV({ ...v, active: x.length > 0 })} />
      </Card>
    </section>
  );
}

function Places({ onPickRequest }: { onPickRequest: PickRequest }) {
  const blank = { id: '', name: '', address: '', lat: null as number | null, lon: null as number | null };
  const [list, setList] = useState<Place[]>([]);
  const [p, setP] = useState(blank);
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const { failed, reload } = useLoad<Place[]>(`/places?q=${encodeURIComponent(q)}`, setList);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { id, ...rest } = p;
    try {
      if (id) await api('PUT', `/admin/places/${id}`, rest);
      else await api('POST', '/admin/places', rest);
      setP(blank);
      setMsg('Guardado');
      reload();
    } catch (err) { setMsg(adminError(err)); }
  }
  async function remove() {
    if (!window.confirm(`¿Eliminar ${p.name}?`)) return;
    try {
      await api('DELETE', `/admin/places/${p.id}`);
      setP(blank);
      setMsg('Eliminado');
      reload();
    } catch (err) { setMsg(adminError(err)); }
  }

  return (
    <section>
      <Picks items={list} label={(x) => x.name} selected={p.id} onPick={(x) => { setP(x); setMsg(''); }} create="Nuevo lugar" onNew={() => { setP(blank); setMsg(''); }} empty={q ? 'Ningún lugar con ese nombre' : 'Todavía no hay lugares'} failed={failed}>
        <label className="field"><span>Buscar lugar</span><input value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </Picks>
      <Card title={p.id ? 'Editar lugar' : 'Nuevo lugar'} action="Guardar lugar" disabled={!p.name || !p.address || p.lat === null} hint={!p.name || !p.address ? 'Completá nombre y dirección' : p.lat === null ? 'Marcá el punto en el mapa' : ''} msg={msg} onEdit={() => setMsg('')} onSubmit={save}
        extra={p.id && <button type="button" className="quiet" onClick={remove}>Eliminar lugar</button>}>
        <label className="field"><span>Nombre del lugar</span><input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></label>
        <label className="field"><span>Dirección del lugar</span><input value={p.address} onChange={(e) => setP({ ...p, address: e.target.value })} /></label>
        <div className="line">
          <button type="button" className="tool" onClick={() => onPickRequest((pt) => { setP((x) => ({ ...x, lat: pt.lat, lon: pt.lon })); return false; })}><Icon name="pin" />Marcar punto</button>
          {p.lat !== null && <p className="ok">Punto marcado</p>}
        </div>
      </Card>
    </section>
  );
}

function Params({ onPickRequest }: { onPickRequest: PickRequest }) {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [zone, setZone] = useState<LatLon[]>([]);
  const [msg, setMsg] = useState('');
  const apply = (c: Config) => { setCfg(c); setVals(Object.fromEntries(PARAM_KEYS.map((k) => [k, String(c[k])]))); setZone([]); };
  const { failed } = useLoad<Config>('/admin/config', apply);
  const pts = useRef<LatLon[]>([]);

  function markZone() {
    pts.current = [];
    setZone([]);
    setMsg('');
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
    for (const k of PARAM_KEYS) if (vals[k] !== String(cfg[k])) body[k] = vals[k].trim() === '' ? NaN : Number(vals[k]);
    if (Object.values(body).some((n) => !Number.isInteger(n))) return setMsg('Valor inválido');
    if (zone.length === 4) body.centralZone = zone;
    if (!Object.keys(body).length) return setMsg('Sin cambios');
    try {
      apply(await api<Config>('PUT', '/admin/config', body));
      setMsg('Guardado');
    } catch (err) { setMsg(errorText(err)); }
  }

  if (!cfg) return failed ? <LoadFailed /> : <p className="empty">Cargando…</p>;
  return (
    <section className="solo">
      <Card title="Parámetros" action="Guardar parámetros" hint="Los cambios valen desde que se guardan" msg={msg} onEdit={() => setMsg('')} onSubmit={save}>
        {PARAMS.map(([title, note, fields]) => (
          <fieldset key={title} className="trio">
            <legend>{title}{note && <small>{note}</small>}</legend>
            {fields.map(([k, l]) => (
              <label className="field" key={k}><span>{l}</span><input type="number" value={vals[k] ?? ''} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} /></label>
            ))}
          </fieldset>
        ))}
        <fieldset>
          <legend>Zona de la central<small>dentro de ella, un móvil libre entra en la fila</small></legend>
          <div className="line">
            <button type="button" className="tool" onClick={markZone}><Icon name="pin" />Marcar zona</button>
            <p>{zone.length ? `Zona nueva: ${zone.length}/4 puntos` : `Zona actual: ${cfg.centralZone.length} puntos`}</p>
          </div>
        </fieldset>
      </Card>
    </section>
  );
}

export function Admin({ onPickRequest }: { onPickRequest: PickRequest }) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const { failed, reload } = useLoad<Vehicle[]>('/admin/vehicles', (r) => setVehicles(r.sort((a, b) => byName(a.label, b.label))));
  const [view, setView] = useState('Choferes');
  // todas montadas: cambiar de vista no pierde lo que se estaba editando
  const views = {
    Choferes: <Drivers vehicles={vehicles} />,
    Autos: <Vehicles list={vehicles} failed={failed} reload={reload} />,
    Lugares: <Places onPickRequest={onPickRequest} />,
    Parámetros: <Params onPickRequest={onPickRequest} />,
  };
  return (
    <div className="admin page">
      <div className="seg" role="group" aria-label="Qué administrar">
        {Object.keys(views).map((v) => <button type="button" key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v}</button>)}
      </div>
      {Object.entries(views).map(([v, el]) => <div className="pane" key={v} hidden={view !== v}>{el}</div>)}
    </div>
  );
}
