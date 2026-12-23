import type { MessageView, OrderStatus, Payment, Trip } from '@central/core';

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

function meters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Envía si no hay lectura anterior, pasaron 10 s o más, o se movió 30 m o más.
export function shouldSendFix(
  last: { lat: number; lon: number; at: number } | null,
  next: { lat: number; lon: number },
  now: number,
): boolean {
  return !last || now - last.at >= 10_000 || meters(last, next) >= 30;
}

export const secondsLeft = (deadline: string, now: number): number =>
  Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));

const PAYMENT: Record<Payment, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', debit: 'Débito', qr: 'QR', company: 'Cuenta empresa', art: 'ART',
};
export const paymentLabel = (p: Payment): string => PAYMENT[p];

// A mano: el toLocaleString de Hermes no separa miles igual en todos los teléfonos.
export const money = (n: number) => `$ ${String(n).replace(/\B(?=(\d{3})+$)/g, '.')}`;
export const fareLabel = ({ fare, prepaid }: Pick<Trip, 'fare' | 'prepaid'>): string | null =>
  prepaid ? 'Ya está pago: no cobrar' : fare === null ? null : `Importe estimado: ${money(fare)}`;

/** Al terminar no se muestra ningún importe nuestro: por ley vale el de la tickera del auto. */
export const finalLabel = ({ prepaid }: Pick<Trip, 'prepaid'>): string =>
  prepaid ? 'Ya está pago: no cobrar' : 'Cobrá lo que marca la tickera';

/** Pesos enteros escritos por el chofer. Con puntos o comas da null: adivinar podría multiplicar el importe por cien. */
export const meterAmount = (text: string): number | null => {
  const n = /^\d+$/.test(text.trim()) ? Number(text) : 0;
  return n >= 1 && n <= 10_000_000 ? n : null; // mismo tope que el servidor
};

const STEPS: Partial<Record<OrderStatus, { step: 'start_route' | 'pickup' | 'finish'; label: string }>> = {
  assigned: { step: 'start_route', label: 'Voy en camino' },
  en_route: { step: 'pickup', label: 'Pasajero a bordo' },
  on_board: { step: 'finish', label: 'Finalizar viaje' },
};
export const nextStep = (status: OrderStatus) => STEPS[status] ?? null;

export const STATUS_LABEL: Partial<Record<OrderStatus, string>> = {
  assigned: 'Asignado', en_route: 'En camino', on_board: 'Con pasajero',
};

// Los propios van siempre a 'operators' y no cuentan.
export const unread = (messages: MessageView[], lastSeenAt: string | null): number =>
  messages.filter((m) => m.to !== 'operators' && (!lastSeenAt || m.at > lastSeenAt)).length;
