import type { LatLon } from '@central/core';

export interface EtaProvider {
  etas(from: { id: string; pos: LatLon }[], to: LatLon): Promise<{ etaSec: Map<string, number>; degraded: boolean }>;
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
  return {
    async etas(from, to) {
      const etaSec = new Map<string, number>();
      if (from.length === 0) return { etaSec, degraded: false };
      try {
        const coords = [...from.map(f => f.pos), to].map(p => `${p.lon},${p.lat}`).join(';');
        const sources = from.map((_, i) => i).join(';');
        const res = await fetchImpl(`${baseUrl}/table/v1/driving/${coords}?sources=${sources}&destinations=${from.length}`,
          { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) throw new Error(`OSRM ${res.status}`);
        const body = (await res.json()) as { code: string; durations: (number | null)[][] };
        if (body.code !== 'Ok') throw new Error(`OSRM ${body.code}`);
        from.forEach((f, i) => {
          const d = body.durations[i]?.[0];
          if (typeof d === 'number') etaSec.set(f.id, d);
        });
        return { etaSec, degraded: false };
      } catch {
        // shortcut: el fallback ignora calles; sólo para que nunca se trabe un pedido si OSRM cae.
        etaSec.clear();
        for (const f of from) etaSec.set(f.id, haversineMeters(f.pos, to) / SPEED_MPS);
        return { etaSec, degraded: true };
      }
    },
  };
}
