import type { DriverMsg, LatLon, ToDriver } from '@central/core';

export const BBOX = { minLon: -62.16, maxLon: -62.0, minLat: -31.5, maxLat: -31.36 };
export const CENTER: LatLon = { lat: (BBOX.minLat + BBOX.maxLat) / 2, lon: (BBOX.minLon + BBOX.maxLon) / 2 };
export const randomPoint = (rng: () => number): LatLon =>
  ({ lat: BBOX.minLat + rng() * (BBOX.maxLat - BBOX.minLat), lon: BBOX.minLon + rng() * (BBOX.maxLon - BBOX.minLon) });
const clamp = (p: LatLon): LatLon => ({ lat: Math.min(BBOX.maxLat, Math.max(BBOX.minLat, p.lat)), lon: Math.min(BBOX.maxLon, Math.max(BBOX.minLon, p.lon)) });

/** Subconjunto de WebSocket que usamos (el global de Node 22 y los falsos de test lo cumplen). */
export interface WsLike {
  send(data: string): void; close(): void;
  onopen: (() => void) | null; onmessage: ((e: { data: unknown }) => void) | null; onclose: (() => void) | null;
}

export interface SimClock { now(): number; scale: number }
export const REAL_CLOCK: SimClock = { now: () => Date.now(), scale: 1 };

export interface Behavior { accept: number; reject: number; ignore: number; dropPerHour: number }
export interface SimDriverOpts {
  baseUrl: string; username: string; password: string; rng: () => number; osrmUrl: string; behavior: Behavior;
  central?: LatLon; /** Reloj acelerado (tests): los plazos se dividen por `scale`. Default: tiempo real. */ clock?: SimClock; wsFactory?: (url: string) => WsLike; fetchImpl?: typeof fetch;
}

const DEAD_MS = 25_000; // igual que la app
const FIX_MS = 10_000, SPEED_MPS = 8; // ~29 km/h
const metersBetween = (a: LatLon, b: LatLon) => {
  const dy = (b.lat - a.lat) * 111_320, dx = (b.lon - a.lon) * 111_320 * Math.cos(a.lat * Math.PI / 180);
  return Math.hypot(dx, dy);
};

type Mode = { k: 'idle' } | { k: 'toPickup'; orderId: string } | { k: 'trip'; orderId: string };

export class SimDriver {
  pos: LatLon;
  mode: Mode = { k: 'idle' };
  private path: LatLon[] = [];
  private ws: WsLike | null = null;
  private ready = false;
  private token = '';
  private stopped = false;
  private loitering = false;
  private offered = new Map<string, LatLon>(); // ofertas abiertas -> pickup
  private dog: ReturnType<typeof setTimeout> | null = null;
  private lostSignal = false; // corte simulado: sin señal un rato, no un problema del servidor
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private fixTimer: ReturnType<typeof setInterval> | null = null;
  private f: typeof fetch;

  constructor(private o: SimDriverOpts) {
    this.f = o.fetchImpl ?? fetch;
    this.pos = randomPoint(o.rng);
  }

  private after(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const t = setTimeout(() => { this.timers.delete(t); if (!this.stopped) fn(); }, ms / (this.o.clock?.scale ?? 1));
    this.timers.add(t);
    return t;
  }
  private get central() { return this.o.central ?? CENTER; }

  async start(): Promise<void> {
    const r = await this.f(`${this.o.baseUrl}/auth/driver/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: this.o.username, password: this.o.password }),
    });
    if (!r.ok) throw new Error(`login ${this.o.username}: HTTP ${r.status}`);
    this.token = ((await r.json()) as { token: string }).token;
    this.connect();
    await this.goTo(randomPoint(this.o.rng));
    if (this.stopped) return;
    this.fixTimer = setInterval(() => void this.tick(), FIX_MS / (this.o.clock?.scale ?? 1));
  }

  stop(): void {
    this.stopped = true;
    if (this.fixTimer) clearInterval(this.fixTimer);
    for (const t of this.timers) clearTimeout(t);
    this.ws?.close();
  }

  private connect(): void {
    const url = `${this.o.baseUrl.replace(/^http/, 'ws')}/ws?token=${this.token}`;
    const ws = this.o.wsFactory ? this.o.wsFactory(url) : new (globalThis as unknown as { WebSocket: new (u: string) => WsLike }).WebSocket(url);
    this.ws = ws; this.ready = false;
    this.watch(ws); // desde el intento: conectar también puede quedar colgado
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.ready = true;
      this.send({ t: 'state', state: this.mode.k === 'idle' ? 'free' : 'busy' }); this.send({ t: 'fix', ...this.pos });
      void this.sync();
    };
    ws.onmessage = e => {
      if (this.ws !== ws) return;
      this.watch(ws);
      try {
        const m = JSON.parse(String(e.data)) as ToDriver;
        if (m.t === 'offer') this.onOffer(m.orderId, m.pickup);
        else if (m.t === 'offer_closed' && m.reason !== 'accepted') { this.offered.delete(m.orderId); this.abandon(m.orderId); }
        else if (m.t === 'trip_state' && m.status === 'cancelled') this.abandon(m.orderId);
        else if (m.t === 'trip_state' && m.status !== 'finished' && (this.mode.k === 'idle' || this.mode.orderId !== m.orderId)) void this.sync();
      } catch { /* ruido */ }
    };
    ws.onclose = () => this.lost(ws);
  }

  private lost(ws: WsLike): void {
    if (this.ws !== ws) return;
    this.ws = null; this.ready = false;
    if (this.dog) clearTimeout(this.dog);
    this.dog = null;
    if (this.stopped) return;
    // corte simulado: 5–60 s sin señal; si lo cortó el servidor, reintenta como la app, en 10 s o menos
    this.after(this.lostSignal ? 5000 + this.o.rng() * 55_000 : 1000 + this.o.rng() * 9000, () => this.connect());
    this.lostSignal = false;
  }

  private watch(ws: WsLike): void {
    if (this.dog) clearTimeout(this.dog);
    this.dog = this.after(DEAD_MS, () => { this.lost(ws); ws.close(); });
  }

  /** Como la app al conectar: el viaje en curso es el que dice el servidor. */
  private async sync(): Promise<void> {
    const ws = this.ws;
    let t: { orderId: string; status: string; pickup: LatLon } | null;
    try {
      const r = await this.f(`${this.o.baseUrl}/driver/me`, { headers: { authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(10_000 / (this.o.clock?.scale ?? 1)) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      t = ((await r.json()) as { trip: typeof t }).trip;
    } catch { this.after(3000, () => { if (this.ws === ws && ws) void this.sync(); }); return; } // si la conexión cambió, la nueva ya lo pide
    if (this.stopped) return;
    if (!t) { if (this.mode.k !== 'idle') this.abandon(this.mode.orderId); return; }
    const { orderId, status, pickup } = t;
    this.loitering = false;
    if (status === 'on_board') { this.ride(orderId); return; }
    if (status === 'assigned') this.send({ t: 'trip', orderId, step: 'start_route' });
    this.mode = { k: 'toPickup', orderId };
    await this.goTo(clamp(pickup));
  }

  private ride(orderId: string): void {
    this.mode = { k: 'trip', orderId };
    this.after((5 + this.o.rng() * 15) * 60_000, () => this.finish(orderId));
  }

  private send(m: DriverMsg): void {
    if (this.ready && this.ws) this.ws.send(JSON.stringify(m));
  }

  /** Viaje caído (oferta vencida/cancelada, aceptación tardía): vuelve a circular libre. */
  private abandon(orderId: string): void {
    if (this.mode.k === 'idle' || this.mode.orderId !== orderId) return;
    this.mode = { k: 'idle' };
    void this.goTo(randomPoint(this.o.rng));
  }

  private onOffer(orderId: string, pickup: LatLon): void {
    this.offered.set(orderId, pickup);
    const { accept, reject } = this.o.behavior;
    const roll = this.o.rng();
    if (roll < accept) this.after(3000 + this.o.rng() * 9_000, () => void this.accept(orderId));
    else if (roll < accept + reject) this.after(3000 + this.o.rng() * 9_000, () => this.send({ t: 'offer_reply', orderId, accept: false }));
    // else: no responde, el servidor vence la oferta
  }

  private async accept(orderId: string): Promise<void> {
    const pickup = this.offered.get(orderId);
    if (!pickup) return; // la oferta se cerró antes de responder
    this.send({ t: 'offer_reply', orderId, accept: true });
    this.send({ t: 'trip', orderId, step: 'start_route' });
    this.mode = { k: 'toPickup', orderId }; this.loitering = false;
    await this.goTo(clamp(pickup));
  }

  private async goTo(dest: LatLon): Promise<void> {
    const from = this.pos;
    this.path = [dest]; // sin OSRM: línea recta (queda dentro del bbox por ser convexo)
    try {
      const r = await this.f(`${this.o.osrmUrl}/route/v1/driving/${from.lon},${from.lat};${dest.lon},${dest.lat}?overview=full&geometries=geojson`);
      if (!r.ok) return;
      const c = ((await r.json()) as { routes?: { geometry: { coordinates: [number, number][] } }[] }).routes?.[0]?.geometry.coordinates;
      if (c && c.length > 1) this.path = c.slice(1).map(([lon, lat]) => ({ lat, lon }));
    } catch { /* OSRM caído: queda la recta */ }
  }

  private advance(): boolean {
    let left = SPEED_MPS * FIX_MS / 1000;
    while (left > 0 && this.path.length) {
      const next = this.path[0]!, d = metersBetween(this.pos, next);
      if (d <= left) { this.pos = next; this.path.shift(); left -= d; }
      else { const k = left / d; this.pos = { lat: this.pos.lat + (next.lat - this.pos.lat) * k, lon: this.pos.lon + (next.lon - this.pos.lon) * k }; left = 0; }
    }
    return this.path.length === 0;
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    if (this.ready && this.o.rng() < this.o.behavior.dropPerHour * FIX_MS / 3_600_000) { this.lostSignal = true; this.ws?.close(); return; }
    const arrived = this.loitering ? false : this.advance();
    this.send({ t: 'fix', ...this.pos });
    if (!arrived) return;
    const m = this.mode;
    if (m.k === 'toPickup') {
      this.send({ t: 'trip', orderId: m.orderId, step: 'pickup' });
      this.ride(m.orderId);
      await this.goTo(randomPoint(this.o.rng));
    } else if (m.k === 'idle' && metersBetween(this.pos, this.central) < 60) {
      // En la central (60 m: OSRM ajusta el destino a la calle, a veces a ~35 m del punto): se queda quieto 3–15 min (así entra y se sostiene en la fila).
      this.loitering = true;
      this.after((3 + this.o.rng() * 12) * 60_000, () => { if (this.loitering) { this.loitering = false; void this.goTo(randomPoint(this.o.rng)); } });
    } else await this.goTo(this.o.rng() < 0.2 ? this.central : randomPoint(this.o.rng));
  }

  private finish(orderId: string): void {
    if (this.mode.k !== 'trip' || this.mode.orderId !== orderId) return;
    this.send({ t: 'trip', orderId, step: 'finish' });
    this.send({ t: 'state', state: 'free' });
    this.mode = { k: 'idle' };
    // Libre: con prob. 0.2 vuelve a la central (ejercita la fila).
    void this.goTo(this.o.rng() < 0.2 ? this.central : randomPoint(this.o.rng));
  }
}
