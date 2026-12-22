import { describe, expect, it } from 'vitest';
import type { MovilView } from '@central/core';
import type { Wire } from './api';
import { movilLook } from './movilStatus';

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
