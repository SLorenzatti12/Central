import type { LatLon } from '@central/core';

export interface EtaProvider {
  etas(from: { id: string; pos: LatLon }[], to: LatLon): Promise<{ etaSec: Map<string, number>; distM?: Map<string, number>; degraded: boolean }>;
}

const SPEED_MPS = 8.33;

function haversineMeters(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export function createOsrmEta(baseUrl: string, fetchImpl: typeof fetch = fetch, timeoutMs = 2000): EtaProvider {
  const base = baseUrl.replace(/\/$/, '');
  return {
    async etas(from, to) {
      const etaSec = new Map<string, number>();
      const distM = new Map<string, number>();
      if (from.length === 0) return { etaSec, degraded: false };
      try {
        const coords = [...from.map(f => f.pos), to].map(p => `${p.lon},${p.lat}`).join(';');
        const sources = from.map((_, i) => i).join(';');
        const res = await fetchImpl(`${base}/table/v1/driving/${coords}?sources=${sources}&destinations=${from.length}&annotations=duration,distance`,
          { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) throw new Error(`OSRM ${res.status}`);
        const body = (await res.json()) as { code: string; durations: (number | null)[][]; distances?: (number | null)[][] };
        if (body.code !== 'Ok') throw new Error(`OSRM ${body.code}`);
        const d = body.durations;
        if (!Array.isArray(d) || d.length !== from.length || d.some(r => !Array.isArray(r))) throw new Error('OSRM respuesta malformada');
        from.forEach((f, i) => {
          const d = body.durations[i]?.[0];
          if (typeof d === 'number') etaSec.set(f.id, d);
          const m = body.distances?.[i]?.[0];
          if (typeof m === 'number') distM.set(f.id, Math.round(m));
        });
        return { etaSec, distM, degraded: false };
      } catch (e) {
        console.warn(`OSRM no disponible, usando distancia: ${e instanceof Error ? e.message : e}`);
        // shortcut: el fallback ignora calles (haversine a 30 km/h); sólo para que nunca se trabe un pedido si OSRM cae. Si OSRM cae seguido, monitorearlo y alertar.
        etaSec.clear();
        for (const f of from) etaSec.set(f.id, haversineMeters(f.pos, to) / SPEED_MPS);
        return { etaSec, degraded: true };
      }
    },
  };
}
