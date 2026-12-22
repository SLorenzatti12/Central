import { describe, expect, it } from 'vitest';
import { nextStep, paymentLabel, secondsLeft, shouldSendFix } from './rules';

const last = { lat: -31.43, lon: -62.08, at: 1_000_000 };

describe('shouldSendFix', () => {
  it('sin anterior envía', () => {
    expect(shouldSendFix(null, { lat: 0, lon: 0 }, 0)).toBe(true);
  });
  it('5 s y 10 m: no', () => {
    expect(shouldSendFix(last, { lat: last.lat + 0.00009, lon: last.lon }, last.at + 5000)).toBe(false);
  });
  it('5 s y 40 m: sí', () => {
    expect(shouldSendFix(last, { lat: last.lat + 0.00036, lon: last.lon }, last.at + 5000)).toBe(true);
  });
  it('11 s y 0 m: sí', () => {
    expect(shouldSendFix(last, { lat: last.lat, lon: last.lon }, last.at + 11_000)).toBe(true);
  });
  it('reenvía el mismo punto parado: no a los 9 s, sí a los 10 s', () => {
    const same = { lat: last.lat, lon: last.lon };
    expect(shouldSendFix(last, same, last.at + 9_000)).toBe(false);
    expect(shouldSendFix(last, same, last.at + 10_000)).toBe(true);
  });
});

describe('secondsLeft', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  it('redondea hacia arriba', () => {
    expect(secondsLeft(new Date(now + 59_200).toISOString(), now)).toBe(60);
  });
  it('vencida da 0, nunca negativo', () => {
    expect(secondsLeft(new Date(now - 5000).toISOString(), now)).toBe(0);
  });
});

describe('paymentLabel', () => {
  it('etiquetas de la consola', () => {
    expect(paymentLabel('cash')).toBe('Efectivo');
    expect(paymentLabel('company')).toBe('Cuenta empresa');
  });
});

describe('nextStep', () => {
  it('asignado → en camino', () => expect(nextStep('assigned')).toEqual({ step: 'start_route', label: 'Voy en camino' }));
  it('en camino → pasajero a bordo', () => expect(nextStep('en_route')).toEqual({ step: 'pickup', label: 'Pasajero a bordo' }));
  it('con pasajero → finalizar', () => expect(nextStep('on_board')).toEqual({ step: 'finish', label: 'Finalizar viaje' }));
  it('finalizado → null', () => expect(nextStep('finished')).toBeNull());
});
