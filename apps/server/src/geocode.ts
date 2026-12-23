import type { LatLon } from '@central/core';
import type { Sql } from './db.js';

/** Caja de la ciudad (San Francisco, Córdoba); compartida con POST /orders. */
export const inCity = (p: LatLon): boolean => p.lon >= -62.16 && p.lon <= -62.00 && p.lat >= -31.50 && p.lat <= -31.36;

export interface GeoResult { label: string; pickup: LatLon; source: 'place' | 'history' | 'osm' }

type OsmRow = { display_name?: string; name?: string; lat?: string; lon?: string; address?: { road?: string; house_number?: string } };
/** "Belgrano 1500" o "Terminal de Omnibus - Boulevard 9 de Julio"; sin calle, el texto completo de OSM. */
function osmLabel(r: OsmRow): string | undefined {
  const { road, house_number } = r.address ?? {};
  if (!road) return r.display_name;
  const street = [road, house_number].filter(Boolean).join(' ');
  return r.name && r.name !== road ? `${r.name} - ${street}` : street;
}

const esc = (s: string) => s.replace(/[\\%_]/g, '\\$&');

// shortcut: Nominatim público (máx 1 req/s); pasar a Nominatim autoalojado antes de operar con tráfico real.
export async function geocode(q: string, deps: { sql: Sql; fetchImpl?: typeof fetch }): Promise<GeoResult[]> {
  q = q.trim();
  if (!q) return [];
  const pat = `%${esc(q)}%`;
  const out: GeoResult[] = [];
  const seen = new Set<string>();
  const add = (r: GeoResult) => {
    const k = r.label.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(r); }
  };
  for (const p of await deps.sql`select name, address, lat, lon from places where name ilike ${pat} order by name limit 10`)
    add({ label: `${p.name} - ${p.address}`, pickup: { lat: p.lat, lon: p.lon }, source: 'place' });
  for (const h of await deps.sql`select distinct on (address) address, pickup_lat, pickup_lon from orders
      where address ilike ${pat} order by address, created_at desc limit 10`)
    add({ label: h.address, pickup: { lat: h.pickup_lat, lon: h.pickup_lon }, source: 'history' });
  if (out.length < 3 && q.length >= 3) {
    try {
      const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&q=' + encodeURIComponent(`${q}, San Francisco, Córdoba`) +
        '&viewbox=-62.16,-31.36,-62.00,-31.50&bounded=1&countrycodes=ar&limit=5';
      const res = await (deps.fetchImpl ?? fetch)(url, { headers: { 'User-Agent': 'remis-central/0.1' }, signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      for (const r of await res.json() as OsmRow[]) {
        const pickup = { lat: Number(r.lat), lon: Number(r.lon) };
        const label = osmLabel(r);
        // Number(undefined) = NaN; Number(null) = 0 queda fuera de la caja.
        if (typeof label !== 'string' || !Number.isFinite(pickup.lat) || !Number.isFinite(pickup.lon) || !inCity(pickup)) continue;
        add({ label, pickup, source: 'osm' });
      }
    } catch (e) {
      console.warn(`geocode: Nominatim falló (${(e as Error).message}); sólo resultados locales`);
    }
  }
  return out.slice(0, 10);
}
