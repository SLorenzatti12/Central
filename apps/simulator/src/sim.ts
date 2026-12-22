import { pathToFileURL } from 'node:url';
import type { LatLon, MovilView, ToOperator } from '@central/core';
import { SimDriver } from './driver.js';
import { startOrderGenerator } from './orders.js';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const arg = (name: string, def: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] ?? def : def; };
const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`Falta la variable de entorno ${k}`); return v; };

async function main(): Promise<void> {
  const drivers = Number(arg('drivers', '25')), seed = Number(arg('seed', '42')), minutes = Number(arg('minutes', '60'));
  const profile = arg('profile', 'normal') as 'normal' | 'busy';
  const [hh, mm] = arg('start', '22:00').split(':').map(Number) as [number, number];
  const baseUrl = process.env.SIM_BASE_URL ?? 'http://localhost:3000';
  const osrmUrl = process.env.OSRM_URL ?? 'http://localhost:5001';
  if (!(drivers > 0) || !['normal', 'busy'].includes(profile) || Number.isNaN(hh) || Number.isNaN(mm)) throw new Error('Argumentos inválidos');
  const sims: SimDriver[] = [];
  let shutdown: () => void = () => { sims.forEach(s => s.stop()); process.exit(0); };
  process.once('SIGINT', () => shutdown());

  // El admin también pasa donde se pide operador: un solo login sirve para el alta y para los pedidos.
  const login = await fetch(`${baseUrl}/auth/operator/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: need('SIM_ADMIN_USER'), password: need('SIM_ADMIN_PASS') }),
  });
  if (!login.ok) throw new Error(`Login de admin falló: HTTP ${login.status}`);
  const token = ((await login.json()) as { token: string }).token;
  const api = async (method: string, path: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });

  const cfg = (await (await api('GET', '/admin/config')).json()) as { centralZone: LatLon[] };
  const z = cfg.centralZone;
  const central = z.length ? { lat: z.reduce((s, p) => s + p.lat, 0) / z.length, lon: z.reduce((s, p) => s + p.lon, 0) / z.length } : undefined;

  for (let i = 1; i <= drivers; i++) {
    const username = `sim${String(i).padStart(2, '0')}`, password = `sim-${seed}-${username}`;
    const vr = await api('POST', '/admin/vehicles', { plate: `SIM${String(i).padStart(3, '0')}`, label: `Sim ${i}` });
    let vehicleId: string | undefined;
    if (vr.status === 201) vehicleId = ((await vr.json()) as { id: string }).id;
    else if (vr.status === 409) vehicleId = ((await (await api('GET', '/admin/vehicles')).json()) as { id: string; plate: string }[]).find(v => v.plate === `SIM${String(i).padStart(3, '0')}`)?.id;
    if (!vehicleId) throw new Error(`No se pudo crear el auto de ${username}`);
    const dr = await api('POST', '/admin/drivers', { username, password, name: `Sim ${i}`, vehicleIds: [vehicleId] });
    if (dr.status === 409) { // ya existe: se actualiza para que la contraseña y el auto coincidan
      const d = ((await (await api('GET', '/admin/drivers')).json()) as { id: string; username: string }[]).find(x => x.username === username);
      if (d) await api('PUT', `/admin/drivers/${d.id}`, { username, password, name: `Sim ${i}`, vehicleIds: [vehicleId] });
    } else if (dr.status !== 201) throw new Error(`No se pudo crear a ${username}: HTTP ${dr.status}`);
    sims.push(new SimDriver({ baseUrl, username, password, rng: mulberry32(seed + i), osrmUrl, central, behavior: { accept: 0.75, reject: 0.1, ignore: 0.15, dropPerHour: 0.5 } }));
  }
  await Promise.all(sims.map(s => s.start().catch(e => console.error(String(e)))));

  const stopOrders = startOrderGenerator({ baseUrl, token, rng: mulberry32(seed + 10_000), profile, central, startMinutes: hh * 60 + mm, inPersonShare: 0.3, onError: e => console.error(String(e)) });

  // Estado para la línea de resumen: snapshot + deltas del WS de operador.
  const moviles = new Map<string, MovilView>(); let queueLen = 0;
  const ows = new (globalThis as unknown as { WebSocket: new (u: string) => { onmessage: ((e: { data: unknown }) => void) | null; close(): void } }).WebSocket(`${baseUrl.replace(/^http/, 'ws')}/ws?token=${token}`);
  ows.onmessage = e => {
    let m: ToOperator;
    try { m = JSON.parse(String(e.data)) as ToOperator; } catch { return; }
    if (m.t === 'snapshot') { moviles.clear(); m.moviles.forEach(v => moviles.set(v.driverId, v)); queueLen = m.queue.length; }
    else if (m.t === 'movil') moviles.set(m.movil.driverId, m.movil);
    else if (m.t === 'movil_gone') moviles.delete(m.driverId);
    else if (m.t === 'queue') queueLen = m.queue.length;
  };
  const status = setInterval(async () => {
    try {
      const orders = (await (await api('GET', '/orders/active')).json()) as { status: string }[];
      const count = (xs: string[]) => xs.reduce<Record<string, number>>((a, k) => (a[k] = (a[k] ?? 0) + 1, a), {});
      const mv = count([...moviles.values()].map(v => !v.connected ? 'offline' : v.state));
      console.log(`pedidos ${JSON.stringify(count(orders.map(o => o.status)))} moviles ${JSON.stringify(mv)} fila ${queueLen}`);
    } catch (e) { console.error(String(e)); }
  }, 30_000);

  await new Promise<void>(res => { setTimeout(res, minutes * 60_000); shutdown = () => res(); });
  clearInterval(status); stopOrders(); ows.close(); sims.forEach(s => s.stop());
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(String(e instanceof Error ? e.message : e)); process.exit(1); });
