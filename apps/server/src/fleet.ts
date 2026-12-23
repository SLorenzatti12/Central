import { removeFromQueue, updateQueue, type DispatchConfig, type Filter, type LatLon, type Movil, type QueueEntry } from '@central/core';

export class Fleet {
  private moviles = new Map<string, Movil>();
  private labels = new Map<string, string>();
  private plates = new Map<string, string>();
  private q: QueueEntry[] = [];
  constructor(private getCfg: () => DispatchConfig) {}

  connect(driverId: string, vehicleId: string, attrs: { driver: Filter[]; vehicle: Filter[] }, label: string, plate = ''): Movil {
    const prev = this.moviles.get(driverId);
    const m: Movil = prev
      ? { ...prev, vehicleId, driverAttrs: attrs.driver, vehicleAttrs: attrs.vehicle, connected: true, away: false }
      : { driverId, vehicleId, driverAttrs: attrs.driver, vehicleAttrs: attrs.vehicle, state: 'free', connected: true, lastFix: null, pendingOfferOrderId: null, alert: false };
    this.moviles.set(driverId, m); this.labels.set(driverId, label); this.plates.set(driverId, plate);
    return m;
  }

  disconnect(driverId: string): void { this.patch(driverId, { connected: false }); }

  remove(driverId: string): void {
    this.moviles.delete(driverId); this.labels.delete(driverId); this.plates.delete(driverId);
    this.q = removeFromQueue(this.q, driverId);
  }

  /** Devuelven true si la fila cambió. */
  fix(driverId: string, pos: LatLon, now: Date): boolean {
    const m = this.patch(driverId, { lastFix: { at: now, pos }, away: false });
    return !!m && this.refreshQueue(m, pos, now);
  }

  setState(driverId: string, state: 'free' | 'busy', now: Date): boolean {
    const m = this.patch(driverId, { state });
    // updateQueue con pos=null conserva el lugar: se usa la última posición conocida; ocupado siempre sale.
    return !!m && (state === 'busy' ? this.dropFromQueue(driverId) : this.refreshQueue(m, m.lastFix?.pos ?? null, now));
  }

  dropFromQueue(driverId: string): boolean {
    const next = removeFromQueue(this.q, driverId);
    const changed = next.length !== this.q.length; this.q = next; return changed;
  }

  setPendingOffer(driverId: string, orderId: string | null): void { this.patch(driverId, { pendingOfferOrderId: orderId }); }
  /** Salió de la app: sin señal ya, sin esperar a que venza la última posición. Conserva su lugar en la fila. */
  setAway(driverId: string): void { this.patch(driverId, { away: true }); }
  setAlert(driverId: string, alert: boolean): void { this.patch(driverId, { alert }); }
  list(): Movil[] { return [...this.moviles.values()]; }
  get(driverId: string): Movil | undefined { return this.moviles.get(driverId); }
  label(driverId: string): string { return this.labels.get(driverId) ?? driverId; }
  plate(driverId: string): string { return this.plates.get(driverId) ?? ''; }
  queue(): QueueEntry[] { return [...this.q]; }

  private patch(driverId: string, p: Partial<Movil>): Movil | undefined {
    const m = this.moviles.get(driverId);
    if (!m) return undefined;
    const n = { ...m, ...p }; this.moviles.set(driverId, n); return n;
  }

  private refreshQueue(m: Movil, pos: LatLon | null, now: Date): boolean {
    const next = updateQueue(this.q, m.driverId, pos, m.state, this.getCfg().centralZone, now);
    const changed = next.length !== this.q.length; this.q = next; return changed;
  }
}
