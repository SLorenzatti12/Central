import { describe, expect, it } from 'vitest';
import type { MovilView } from '@central/core';
import type { Wire } from './api';
import { movilLook, movilTag } from './movilStatus';

const m = (o: Partial<Wire<MovilView>>) => ({ connected: true, signal: true, state: 'free', sanctioned: false, ...o }) as Wire<MovilView>;

describe('movilLook', () => {
  it('desconectado es offline aunque esté ocupado', () => {
    expect(movilLook(m({ connected: false, state: 'busy' })).look).toBe('offline');
  });
  it('conectado sin señal', () => expect(movilLook(m({ signal: false })).look).toBe('no_signal'));
  it('ocupado con señal', () => expect(movilLook(m({ state: 'busy' })).look).toBe('busy'));
  it('libre', () => expect(movilLook(m({})).look).toBe('free'));
  it('propaga sancionado', () => expect(movilLook(m({ sanctioned: true })).sanctioned).toBe(true));
});

it('etiqueta del mapa: sin número o sin patente cae al nombre del auto', () => {
  expect(movilTag({ label: 'Sim 7 · Sim 7', plate: 'SIM007' }, 'number')).toBe('7');
  expect(movilTag({ label: 'Corsa gris · Ana', plate: '' }, 'number')).toBe('Corsa gris');
  expect(movilTag({ label: 'Corsa gris · Ana', plate: '' }, 'plate')).toBe('Corsa gris');
});
