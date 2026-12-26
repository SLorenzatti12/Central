import { randomUUID } from 'node:crypto';
import type { LatLon } from '@central/core';
import { CENTER, REAL_CLOCK, randomPoint, type SimClock } from './driver.js';

const FILTERS = ['transfer', 'trunk', 'vip', 'female_driver', 'ac', 'debit', 'no_gnc', 'wheelchair', 'tickets'];
const PAYMENTS = ['cash', 'transfer', 'debit', 'qr', 'company', 'art'];
const REMOTE_CHANNELS = ['whatsapp', 'phone', 'other'];
const BASE_PER_HOUR = 10;

export interface OrderGenOpts {
  baseUrl: string; token: string; rng: () => number; profile: 'normal' | 'busy'; inPersonShare?: number;
  central?: LatLon; /** Reloj simulado: minutos desde medianoche al arrancar (default 22:00). */ startMinutes?: number;
  clock?: SimClock; fetchImpl?: typeof fetch; onError?: (e: unknown) => void;
}

/** Pedidos/h según perfil y hora simulada: busy = x2, con picos x4 entre 03:00 y 05:00. */
export function ratePerHour(profile: 'normal' | 'busy', simHour: number): number {
  if (profile === 'normal') return BASE_PER_HOUR;
  return simHour >= 3 && simHour < 5 ? BASE_PER_HOUR * 4 : BASE_PER_HOUR * 2;
}

export function startOrderGenerator(o: OrderGenOpts): () => void {
  const f = o.fetchImpl ?? fetch;
  const central = o.central ?? CENTER, share = o.inPersonShare ?? 0.3;
  const clock = o.clock ?? REAL_CLOCK, t0 = clock.now(), startMs = (o.startMinutes ?? 22 * 60) * 60_000;
  const pick = <T,>(a: T[]) => a[Math.floor(o.rng() * a.length)]!;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${o.token}` };
  let places: { address: string; lat: number; lon: number }[] | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null, stopped = false;

  const loadPlaces = async () => {
    if (places) return places;
    try { places = await (await f(`${o.baseUrl}/places`, { headers })).json() as typeof places; } catch { /* sin lugares precargados */ }
    return (places = Array.isArray(places) ? places : []);
  };

  async function create(): Promise<void> {
    const inPerson = o.rng() < share;
    let pickup: LatLon, address: string;
    if (inPerson) { pickup = central; address = 'Central (en persona)'; }
    else {
      const ps = await loadPlaces();
      if (ps.length && o.rng() < 0.5) { const p = pick(ps); pickup = { lat: p.lat, lon: p.lon }; address = p.address; }
      else { pickup = randomPoint(o.rng); address = `Sim ${Math.floor(o.rng() * 3000) + 1}`; }
    }
    const body: Record<string, unknown> = {
      id: randomUUID(), address, pickup, filters: o.rng() < 0.1 ? [pick(FILTERS)] : [], payment: pick(PAYMENTS), prepaid: false,
      channel: inPerson ? 'in_person' : pick(REMOTE_CHANNELS),
    };
    if (!inPerson) body.phone = `3564${Math.floor(100000 + o.rng() * 899999)}`;
    if (o.rng() < 0.05) body.scheduledAt = new Date(clock.now() + (20 + o.rng() * 40) * 60_000).toISOString();
    const r = await f(`${o.baseUrl}/orders`, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`POST /orders: HTTP ${r.status}`);
  }

  const schedule = () => {
    if (stopped) return;
    const simHour = ((startMs + clock.now() - t0) / 3_600_000) % 24;
    const waitMs = -Math.log(1 - o.rng()) / ratePerHour(o.profile, simHour) * 3_600_000 / clock.scale; // proceso de Poisson
    timer = setTimeout(() => { void create().catch(e => o.onError?.(e)); schedule(); }, waitMs);
  };
  schedule();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
