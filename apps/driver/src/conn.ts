import type { DriverMsg, MessageView, ToDriver, Trip } from '@central/core';
import { api, ApiError } from './api';
import type { Action } from './state';
import { wsUrl } from './serverUrl';

export interface WsLike {
  send(data: string): void;
  close(): void;
  readyState?: number;
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
}

export interface ConnOptions {
  base: string;
  token: string;
  ws?: (url: string) => WsLike;
  dispatch: (a: Action) => void;
  onLogout: () => void;
  getFree: () => boolean;
  getFix: () => { lat: number; lon: number } | null;
  getLastMessageAt: () => string | null;
  fetchImpl?: typeof fetch;
}

const OPEN = 1;
const DEAD_MS = 25_000; // el servidor da señal de vida cada 10 s
const EPOCH = '1970-01-01T00:00:00.000Z';

export class Conn {
  private sock: WsLike | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dog: ReturnType<typeof setTimeout> | null = null;
  private delay = 1000;
  private stopped = false;
  // pedidos que el estado del chofer ya conoce (último `me`/oferta); evita leer el estado de React
  private knownTrip: string | null = null;
  private knownOffer: string | null = null;

  constructor(private o: ConnOptions) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.detach();
  }

  private detach(): void {
    if (this.dog) clearTimeout(this.dog);
    this.dog = null;
    const s = this.sock;
    this.sock = null;
    if (s) { s.onopen = s.onmessage = s.onclose = null; s.close(); }
  }

  /** La conexión puede morir sin aviso: sin señales por 25 s se da por perdida. */
  private watch(): void {
    if (this.dog) clearTimeout(this.dog);
    this.dog = setTimeout(() => { this.detach(); this.retry(); }, DEAD_MS);
  }

  private retry(): void {
    this.o.dispatch({ t: 'conn', conn: 'offline' });
    if (this.stopped) return;
    this.timer = setTimeout(() => this.connect(), this.delay);
    this.delay = Math.min(this.delay * 2, 10_000);
  }

  /** Al volver a la app: el socket pudo morir sin avisar. No hace nada si la sesión se abrió en otro teléfono. */
  resume(): void {
    if (this.stopped) return;
    this.stop();
    this.start();
  }

  send(m: DriverMsg): boolean {
    const s = this.sock;
    if (!s || (s.readyState !== undefined && s.readyState !== OPEN)) return false;
    try { s.send(JSON.stringify(m)); return true; } catch { return false; }
  }

  private connect(): void {
    this.timer = null;
    this.o.dispatch({ t: 'conn', conn: 'connecting' });
    const url = wsUrl(this.o.base, this.o.token);
    const w = this.o.ws ? this.o.ws(url) : (new (globalThis as any).WebSocket(url) as WsLike);
    this.sock = w;
    this.watch();
    w.onopen = () => {
      if (this.sock !== w) return;
      this.delay = 1000;
      this.o.dispatch({ t: 'conn', conn: 'online' });
      this.send({ t: 'state', state: this.o.getFree() ? 'free' : 'busy' });
      const fix = this.o.getFix();
      if (fix) this.send({ t: 'fix', lat: fix.lat, lon: fix.lon });
      void this.fetchMe();
      void this.fetchHistory();
    };
    w.onmessage = (e) => {
      if (this.sock !== w) return;
      this.watch();
      let msg: ToDriver;
      try { msg = JSON.parse(String(e.data)); } catch { return; }
      this.onServer(msg);
    };
    w.onclose = (e) => {
      if (this.sock !== w) return;
      this.detach();
      if (e.code === 4401 || e.code === 4001) { this.o.onLogout(); return; } // sesión inválida / cerrada
      if (e.code === 4000) { this.stopped = true; this.o.dispatch({ t: 'conn', conn: 'replaced' }); return; }
      this.retry();
    };
  }

  private onServer(msg: ToDriver): void {
    if (msg.t === 'ping') return;
    if (msg.t === 'offer') this.knownOffer = msg.orderId;
    if (msg.t === 'trip_state') {
      if (msg.status === 'finished' || msg.status === 'cancelled') this.knownTrip = null;
      else if (msg.orderId !== this.knownTrip && msg.orderId !== this.knownOffer) void this.fetchMe();
      else this.knownTrip = msg.orderId;
    }
    this.o.dispatch({ t: 'server', msg });
  }

  private async fetchMe(): Promise<void> {
    const s = this.sock;
    try {
      const me = await api<{ label: string; trip: Trip | null; sanctionedUntil: string | null }>(
        this.o.base, this.o.token, 'GET', '/driver/me', undefined, this.o.fetchImpl);
      this.knownTrip = me.trip?.orderId ?? null;
      this.o.dispatch({ t: 'me', label: me.label, trip: me.trip, sanctionedUntil: me.sanctionedUntil });
    } catch (e) {
      this.apiFailed(e);
      // sin esto vería LIBRE teniendo un viaje; si la conexión cambió, la nueva ya lo pide
      setTimeout(() => { if (s && this.sock === s) void this.fetchMe(); }, 3000);
    }
  }

  private async fetchHistory(): Promise<void> {
    try {
      const since = this.o.getLastMessageAt() ?? EPOCH;
      const messages = await api<MessageView[]>(
        this.o.base, this.o.token, 'GET', `/messages?since=${since}`, undefined, this.o.fetchImpl);
      this.o.dispatch({ t: 'history', messages });
    } catch (e) { this.apiFailed(e); }
  }

  private apiFailed(e: unknown): void {
    if (e instanceof ApiError && e.status === 401) this.o.onLogout();
    // otros fallos: el WS sigue; se reintenta en la próxima reconexión
  }
}
