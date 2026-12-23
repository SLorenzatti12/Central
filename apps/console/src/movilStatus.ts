import type { MovilView } from '@central/core';
import type { Wire } from './api';

export type MovilLook = 'free' | 'no_signal' | 'busy' | 'offline';

export function movilLook(m: Wire<MovilView>): { look: MovilLook; sanctioned: boolean } {
  const look: MovilLook = !m.connected ? 'offline' : !m.signal ? 'no_signal' : m.state === 'busy' ? 'busy' : 'free';
  return { look, sanctioned: m.sanctioned };
}

/** El label es "auto · chofer"; en mapa y tablas alcanza con el auto. */
export const movilShort = (label: string) => label.split(' · ')[0]!;

export type MapTag = 'number' | 'plate';
/** Lo que dice el puntito del mapa: el número del móvil ("Móvil 12" → "12") o la patente; si falta, el nombre del auto. */
export const movilTag = (m: { label: string; plate: string }, tag: MapTag) =>
  (tag === 'plate' ? m.plate : movilShort(m.label).match(/\d+/)?.[0]) || movilShort(m.label);
