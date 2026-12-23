export type Filter = 'transfer' | 'trunk' | 'vip' | 'female_driver' | 'ac' | 'debit' | 'no_gnc' | 'wheelchair' | 'tickets';
export type Payment = 'cash' | 'transfer' | 'debit' | 'qr' | 'company' | 'art';
export type Channel = 'in_person' | 'whatsapp' | 'phone' | 'other';
export type LatLon = { lat: number; lon: number };
export type OrderStatus = 'scheduled' | 'pending' | 'offered' | 'manual' | 'assigned' | 'en_route' | 'on_board' | 'finished' | 'cancelled';

export interface Order {
  id: string; status: OrderStatus; address: string; pickup: LatLon;
  observation: string | null; filters: Filter[]; payment: Payment; prepaid: boolean;
  channel: Channel; phone: string | null; scheduledAt: Date | null;
  driverId: string | null; offerDeadline: Date | null; everManual: boolean;
  distanceM: number | null; startedAt: Date | null; createdByName: string | null; priority: boolean;
  destination: string | null; dropoff: LatLon | null; fare: number | null; finalFare: number | null; meterFare: number | null; // pesos: fare es el estimado al crear; finalFare, el cálculo por GPS, sólo de referencia; meterFare, lo que marcó la tickera (lo que se cobra), si el chofer lo cargó
  createdAt: Date; finishedAt: Date | null; cancelReason: string | null; cancelledAt: Date | null;
}

export type OrderEvent =
  | { type: 'dispatch' }
  | { type: 'offer'; driverId: string; deadline: Date; distanceM: number | null }
  | { type: 'accept'; driverId: string }
  | { type: 'reject'; driverId: string; reason: 'rejected' | 'timeout' }
  | { type: 'to_manual'; reason: 'no_candidates' | 'queue_declined' }
  | { type: 'start_route' } | { type: 'pickup' } | { type: 'finish'; finalFare: number | null }
  | { type: 'cancel'; reason: string };

export interface DispatchConfig {
  offerTimeoutSec: number; scheduledLeadMin: number; signalLostAfterSec: number;
  autoSanctionThreshold: number; autoSanctionWindowMin: number; autoSanctionDurationMin: number;
  fareBase: number; fareBlock: number; farePartialPct: number;
  centralZone: LatLon[];
}

export const DEFAULT_CONFIG: DispatchConfig = {
  offerTimeoutSec: 15, scheduledLeadMin: 15, signalLostAfterSec: 45,
  autoSanctionThreshold: 3, autoSanctionWindowMin: 60, autoSanctionDurationMin: 15,
  fareBase: 2200, fareBlock: 1100, farePartialPct: 70,
  centralZone: [],
};

export interface Movil {
  driverId: string; vehicleId: string; driverAttrs: Filter[]; vehicleAttrs: Filter[];
  state: 'free' | 'busy'; connected: boolean; lastFix: { at: Date; pos: LatLon } | null;
  pendingOfferOrderId: string | null; alert: boolean; // alert: alarma silenciosa abierta
  away?: boolean; // salió de la app: sin señal hasta que mande otra posición
}

/** Alarma silenciosa de un chofer. `label`, `ackedBy` y `closedBy` se copian al momento. */
export interface Alert {
  id: string; driverId: string; label: string; at: Date; pos: LatLon | null;
  ackedAt: Date | null; ackedBy: string | null; closedAt: Date | null; closedBy: string | null; note: string | null;
}

export interface Sanction {
  id: string; driverId: string; from: Date; until: Date; kind: 'auto' | 'manual';
  reason: string; createdBy: string | null; liftedAt: Date | null;
}
