import { describe, expect, it } from 'vitest';
import type { MessageView, Trip } from '@central/core';
import { INITIAL, reduce, type Offer } from './state';

const offer: Offer = { t: 'offer', orderId: 'o1', address: 'Calle 1', pickup: { lat: 1, lon: 2 }, observation: 'timbre', payment: 'cash', scheduledAt: null, deadline: '2026-01-01T00:00:10Z' };
const trip: Trip = { orderId: 'o1', status: 'assigned', address: 'Calle 1', pickup: { lat: 1, lon: 2 }, observation: 'timbre', payment: 'cash', scheduledAt: null, destination: 'Terminal', dropoff: { lat: 3, lon: 4 }, fare: 6270, prepaid: false };
const dest = { destination: 'Terminal', dropoff: { lat: 3, lon: 4 }, fare: 6270, prepaid: false };
const msg = (id: string, at: string): MessageView => ({ id, from: 'c', to: 'd', text: id, audioUrl: null, at });
const srv = (s: typeof INITIAL, m: Parameters<typeof reduce>[1] extends infer A ? A extends { t: 'server'; msg: infer M } ? M : never : never) => reduce(s, { t: 'server', msg: m });
const withOffer = { ...INITIAL, note: 'x', pending: true };

describe('reduce', () => {
  it('offer guarda offer y lastOffer, limpia note y pending', () => {
    const s = srv(withOffer, offer);
    expect(s).toMatchObject({ offer, lastOffer: offer, note: null, pending: false });
  });

  it('offer_closed accepted limpia offer', () => {
    const s = srv(srv(INITIAL, offer), { t: 'offer_closed', orderId: 'o1', reason: 'accepted' });
    expect(s.offer).toBeNull();
    expect(s.lastOffer).toEqual(offer);
  });

  it.each([
    ['rejected', 'Rechazaste la oferta'],
    ['timeout', 'La oferta venció'],
    ['cancelled', 'La central canceló el pedido'],
  ] as const)('offer_closed %s', (reason, note) => {
    const s = srv({ ...srv(INITIAL, offer), pending: true }, { t: 'offer_closed', orderId: 'o1', reason });
    expect(s).toMatchObject({ offer: null, pending: false, note });
  });

  it('offer_closed de otro orderId no toca la oferta', () => {
    const s0 = srv(INITIAL, offer);
    expect(srv(s0, { t: 'offer_closed', orderId: 'o2', reason: 'timeout' })).toBe(s0);
  });

  it('trip_state assigned arma trip desde lastOffer', () => {
    const s = srv({ ...srv(INITIAL, offer), free: true, pending: true }, { t: 'trip_state', orderId: 'o1', status: 'assigned', ...dest });
    expect(s.trip).toEqual(trip);
    expect(s).toMatchObject({ free: false, pending: false });
  });

  it('trip_state en_route actualiza status y pending', () => {
    const s = srv({ ...INITIAL, trip, free: true, pending: true }, { t: 'trip_state', orderId: 'o1', status: 'en_route', ...dest });
    expect(s.trip?.status).toBe('en_route');
    expect(s).toMatchObject({ free: false, pending: false });
  });

  it('trip_state finished libera al chofer', () => {
    const s = srv({ ...INITIAL, trip, pending: true }, { t: 'trip_state', orderId: 'o1', status: 'finished', ...dest });
    expect(s).toMatchObject({ trip: null, free: true, pending: false, done: { address: 'Calle 1', fare: 6270 } });
    expect(reduce(s, { t: 'clearDone' }).done).toBeNull();
  });

  it('trip_state cancelled libera y avisa', () => {
    const s = srv({ ...INITIAL, trip }, { t: 'trip_state', orderId: 'o1', status: 'cancelled', ...dest });
    expect(s).toMatchObject({ trip: null, free: true, note: 'La central canceló el viaje' });
  });

  it('trip_state de pedido desconocido no cambia el trip', () => {
    const s0 = { ...INITIAL, trip };
    expect(srv(s0, { t: 'trip_state', orderId: 'zz', status: 'en_route', ...dest }).trip).toBe(trip);
  });

  it('me reemplaza datos; con viaje pone free false', () => {
    const s = reduce({ ...INITIAL, free: true }, { t: 'me', label: 'Auto 5', trip, sanctionedUntil: 'T' });
    expect(s).toMatchObject({ label: 'Auto 5', trip, sanctionedUntil: 'T', free: false });
    expect(reduce({ ...INITIAL, free: true }, { t: 'me', label: 'A', trip: null, sanctionedUntil: null }).free).toBe(true);
  });

  it('alarma: queda pendiente hasta que la central la confirma, también al reconectar', () => {
    const s = reduce(INITIAL, { t: 'alert', at: 1000 });
    expect(s).toMatchObject({ alertAt: 1000, alert: false, note: null });
    expect(reduce(s, { t: 'alert', at: 2000 }).alertAt).toBe(1000); // apretar de nuevo no cambia la hora
    expect(reduce(s, { t: 'conn', conn: 'online' }).alertAt).toBe(1000);
    const ok = srv(s, { t: 'alert', active: true });
    expect(ok).toMatchObject({ alertAt: null, alert: true, note: null });
    expect(reduce(ok, { t: 'alert', at: 3000 })).toBe(ok);
    expect(srv(ok, { t: 'alert', active: false }).alert).toBe(false);
    expect(reduce(ok, { t: 'conn', conn: 'online' }).alert).toBe(false); // cerrada mientras no había conexión
  });

  it('sanctioned null limpia la sanción', () => {
    const s = srv({ ...INITIAL, sanctionedUntil: 'T' }, { t: 'sanctioned', until: null });
    expect(s.sanctionedUntil).toBeNull();
  });

  it('message no duplica por id', () => {
    const m = msg('a', '2026-01-01T00:00:00Z');
    const s = srv(srv(INITIAL, { t: 'message', msg: m }), { t: 'message', msg: m });
    expect(s.messages).toEqual([m]);
  });

  it('history agrega nuevos y ordena por at', () => {
    const a = msg('a', '2026-01-01T00:00:02Z'), b = msg('b', '2026-01-01T00:00:01Z');
    const s = reduce(reduce(INITIAL, { t: 'history', messages: [a] }), { t: 'history', messages: [a, b] });
    expect(s.messages.map((m) => m.id)).toEqual(['b', 'a']);
  });

  it('sent y clearNote', () => {
    expect(reduce(INITIAL, { t: 'sent' }).pending).toBe(true);
    expect(reduce({ ...INITIAL, note: 'x' }, { t: 'clearNote' }).note).toBeNull();
  });

  it('al volver a la app avisa que la central no lo veía', () => {
    expect(reduce(INITIAL, { t: 'back' }).note).toBe('Saliste de la app: la central no te veía');
  });

  it('conn online descarta la oferta (pudo cerrarse sin conexión); offline la conserva', () => {
    const s = srv(INITIAL, offer);
    expect(reduce(s, { t: 'conn', conn: 'online' }).offer).toBeNull();
    expect(reduce(s, { t: 'conn', conn: 'offline' }).offer).toEqual(offer);
  });

  it('conn y me liberan pending (la respuesta pudo perderse)', () => {
    const p = { ...INITIAL, pending: true };
    expect(reduce(p, { t: 'conn', conn: 'offline' }).pending).toBe(false);
    expect(reduce(p, { t: 'me', label: 'A', trip: null, sanctionedUntil: null }).pending).toBe(false);
  });
});
