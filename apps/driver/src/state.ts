import type { MessageView, ToDriver, Trip } from '@central/core';

export type Offer = Extract<ToDriver, { t: 'offer' }>;

export interface DriverState {
  conn: 'connecting' | 'online' | 'offline' | 'replaced';
  free: boolean; // intención del chofer: LIBRE/OCUPADO
  offer: Offer | null;
  lastOffer: Offer | null;
  note: string | null; // aviso breve ("La oferta venció", etc.)
  trip: Trip | null;
  done: Trip | null; // viaje recién finalizado, con su importe, hasta tocar "Listo"
  pending: boolean; // esperando respuesta a un envío
  messages: MessageView[];
  sanctionedUntil: string | null;
  alertAt: number | null; // alarma silenciosa apretada y todavía sin confirmar por la central (ms)
  alert: boolean; // la central la recibió y sigue abierta
  label: string;
}

export type Action =
  | { t: 'server'; msg: ToDriver }
  | { t: 'me'; label: string; trip: Trip | null; sanctionedUntil: string | null }
  | { t: 'conn'; conn: DriverState['conn'] }
  | { t: 'free'; free: boolean }
  | { t: 'sent' }
  | { t: 'history'; messages: MessageView[] }
  | { t: 'clearNote' }
  | { t: 'back' }
  | { t: 'clearDone' }
  | { t: 'alert'; at: number };

export const INITIAL: DriverState = {
  conn: 'connecting', free: false, offer: null, lastOffer: null, note: null,
  trip: null, done: null, pending: false, messages: [], sanctionedUntil: null, alertAt: null, alert: false, label: '',
};

const CLOSED_NOTE = {
  rejected: 'Rechazaste la oferta',
  timeout: 'La oferta venció',
  cancelled: 'La central canceló el pedido',
} as const;

const byAt = (a: MessageView, b: MessageView) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

function server(s: DriverState, m: ToDriver): DriverState {
  switch (m.t) {
    case 'offer':
      return { ...s, offer: m, lastOffer: m, note: null, pending: false };
    case 'offer_closed':
      if (s.offer?.orderId !== m.orderId) return s;
      if (m.reason === 'accepted') return { ...s, offer: null }; // el viaje llega por trip_state
      return { ...s, offer: null, pending: false, note: CLOSED_NOTE[m.reason] };
    case 'trip_state': {
      if (m.status === 'finished') return { ...s, trip: null, done: s.trip && { ...s.trip, fare: m.fare, prepaid: m.prepaid }, free: true, pending: false };
      if (m.status === 'cancelled') return { ...s, trip: null, free: true, pending: false, note: 'La central canceló el viaje' };
      if (s.trip?.orderId === m.orderId) return { ...s, trip: { ...s.trip, status: m.status }, free: false, pending: false };
      const o = s.lastOffer;
      if (o?.orderId === m.orderId) {
        const { orderId, address, pickup, observation, payment, scheduledAt } = o;
        const { status, destination, dropoff, fare, prepaid } = m;
        return { ...s, trip: { orderId, status, address, pickup, observation, payment, scheduledAt, destination, dropoff, fare, prepaid }, free: false, pending: false };
      }
      return s; // pedido desconocido: Conn vuelve a pedir /driver/me
    }
    case 'message':
      return s.messages.some((x) => x.id === m.msg.id) ? s : { ...s, messages: [...s.messages, m.msg].sort(byAt) };
    case 'sanctioned':
      return { ...s, sanctionedUntil: m.until };
    case 'alert':
      return { ...s, alert: m.active, alertAt: m.active ? null : s.alertAt };
    case 'ping':
      return s;
  }
}

export function reduce(s: DriverState, a: Action): DriverState {
  switch (a.t) {
    case 'server':
      return server(s, a.msg);
    case 'me':
      return { ...s, label: a.label, trip: a.trip, sanctionedUntil: a.sanctionedUntil, free: a.trip ? false : s.free, pending: false };
    case 'conn':
      // la respuesta pudo perderse con el socket; el server no reenvía offer_closed y reenvía la oferta vigente tras 'online'
      return { ...s, conn: a.conn, pending: false, ...(a.conn === 'online' ? { offer: null, alert: false } : {}) }; // si sigue abierta, el server la reenvía
    case 'free':
      return { ...s, free: a.free };
    case 'sent':
      return { ...s, pending: true };
    case 'history': {
      const known = new Set(s.messages.map((x) => x.id));
      const fresh = a.messages.filter((x) => !known.has(x.id));
      return fresh.length ? { ...s, messages: [...s.messages, ...fresh].sort(byAt) } : s;
    }
    case 'clearNote':
      return { ...s, note: null };
    case 'back':
      return { ...s, note: 'Saliste de la app: la central no te veía' };
    case 'alert':
      return s.alert || s.alertAt !== null ? s : { ...s, alertAt: a.at };
    case 'clearDone':
      return { ...s, done: null };
  }
}
