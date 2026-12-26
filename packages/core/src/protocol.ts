import type { Alert, LatLon, Order, OrderStatus, Movil, Payment, Sanction } from './types.js';
import type { QueueEntry } from './queue.js';

// chofer → servidor
export type DriverMsg =
  | { t: 'fix'; lat: number; lon: number }
  | { t: 'state'; state: 'free' | 'busy' }
  | { t: 'away' } // salió de la app o bloqueó el teléfono
  | { t: 'offer_reply'; orderId: string; accept: boolean }
  | { t: 'trip'; orderId: string; step: 'start_route' | 'pickup' | 'finish' }
  | { t: 'alert'; agoSec: number }; // hace cuánto se apretó: no depende del reloj del teléfono

/** Lo que el chofer ve recién al aceptar; la oferta no lo lleva, para que no rechace por destino o importe. */
export type TripInfo = Pick<Order, 'destination' | 'dropoff' | 'fare' | 'prepaid'>;

/** Señal de vida cada 10 s: quien no recibe nada por 25 s da la conexión por muerta y reconecta. */
export type Ping = { t: 'ping' };

// servidor → chofer
export type ToDriver =
  | { t: 'offer'; orderId: string; address: string; pickup: LatLon; observation: string | null; payment: Payment; scheduledAt: string | null; deadline: string }
  | { t: 'offer_closed'; orderId: string; reason: 'accepted' | 'rejected' | 'timeout' | 'cancelled' }
  | { t: 'trip_state'; orderId: string; status: OrderStatus } & TripInfo
  | { t: 'message'; msg: MessageView }
  | { t: 'sanctioned'; until: string | null }
  | { t: 'alert'; active: boolean } // la central la recibió / la cerró
  | Ping;

// servidor → operador
export type ToOperator =
  | { t: 'snapshot'; moviles: MovilView[]; orders: Order[]; queue: QueueEntry[]; sanctions: Sanction[]; alerts: Alert[] }
  | { t: 'movil'; movil: MovilView } | { t: 'movil_gone'; driverId: string }
  | { t: 'order'; order: Order } | { t: 'queue'; queue: QueueEntry[] }
  | { t: 'queue_confirm'; orderId: string; driverId: string }
  | { t: 'sanction'; sanction: Sanction } | { t: 'message'; msg: MessageView }
  | { t: 'alert'; alert: Alert }
  | { t: 'warning'; text: string }
  | Ping;

/** Viaje en curso del chofer, como lo devuelve GET /driver/me. */
export interface Trip extends TripInfo { orderId: string; status: OrderStatus; address: string; pickup: LatLon; observation: string | null; payment: Payment; scheduledAt: string | null }

export type MovilView = Movil & { signal: boolean; sanctioned: boolean; label: string; plate: string };
export interface MessageView { id: string; from: string; to: string; text: string | null; audioUrl: string | null; at: string }

const inRange = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

export function parseDriverMsg(raw: string): DriverMsg | null {
  let m: Record<string, unknown>;
  try {
    const p: unknown = JSON.parse(raw);
    if (typeof p !== 'object' || p === null || Array.isArray(p)) return null;
    m = p as Record<string, unknown>;
  } catch { return null; }
  switch (m.t) {
    case 'fix':
      return inRange(m.lat, 90) && inRange(m.lon, 180) ? { t: 'fix', lat: m.lat, lon: m.lon } : null;
    case 'state':
      return m.state === 'free' || m.state === 'busy' ? { t: 'state', state: m.state } : null;
    case 'away':
      return { t: 'away' };
    case 'offer_reply':
      return id(m.orderId) && typeof m.accept === 'boolean' ? { t: 'offer_reply', orderId: m.orderId, accept: m.accept } : null;
    case 'trip':
      return id(m.orderId) && (m.step === 'start_route' || m.step === 'pickup' || m.step === 'finish')
        ? { t: 'trip', orderId: m.orderId, step: m.step } : null;
    case 'alert':
      return inRange(m.agoSec, 86_400) && m.agoSec >= 0 ? { t: 'alert', agoSec: m.agoSec } : null;
    default: return null;
  }
}
