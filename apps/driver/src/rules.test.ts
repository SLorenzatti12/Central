import { describe, expect, it } from 'vitest';
import type { MessageView } from '@central/core';
import { fareLabel, finalLabel, meterAmount, nextStep, paymentLabel, secondsLeft, shouldSendFix, unread } from './rules';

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

describe('fareLabel', () => {
  it('importe estimado con miles', () => {
    expect(fareLabel({ fare: 6270, prepaid: false })).toBe('Importe estimado: $ 6.270');
    expect(fareLabel({ fare: 1234567, prepaid: false })).toBe('Importe estimado: $ 1.234.567');
  });
  it('prepago avisa que no se cobra, aun sin importe', () => {
    expect(fareLabel({ fare: 6270, prepaid: true })).toBe('Ya está pago: no cobrar');
    expect(fareLabel({ fare: null, prepaid: true })).toBe('Ya está pago: no cobrar');
  });
  it('sin importe no muestra nada', () => {
    expect(fareLabel({ fare: null, prepaid: false })).toBeNull();
  });
});

describe('finalLabel', () => {
  it('manda a la tickera, que por ley es la que vale; prepago no se cobra', () => {
    expect(finalLabel({ prepaid: false })).toBe('Cobrá lo que marca la tickera');
    expect(finalLabel({ prepaid: true })).toBe('Ya está pago: no cobrar');
  });
});

describe('meterAmount', () => {
  it('acepta pesos enteros; con centavos, puntos o fuera de rango no adivina', () => {
    expect(meterAmount('35970')).toBe(35970);
    expect(meterAmount(' 2200 ')).toBe(2200);
    for (const t of ['', '0', '35970,50', '35970.50', '35.970', '-5', 'abc', '10000001']) expect(meterAmount(t)).toBeNull();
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

describe('unread', () => {
  const m = (id: string, to: string, at: string): MessageView => ({ id, from: 'x', to, text: 't', audioUrl: null, at });
  const list = [
    m('1', 'd1', '2026-01-01T10:00:00Z'),
    m('2', 'd1', '2026-01-01T11:00:00Z'),
    m('3', 'operators', '2026-01-01T12:00:00Z'),
  ];
  it('sin lastSeenAt cuenta todos los que no van a operators', () => {
    expect(unread(list, null)).toBe(2);
  });
  it('con lastSeenAt cuenta solo los posteriores', () => {
    expect(unread(list, '2026-01-01T10:00:00Z')).toBe(1);
  });
  it('los propios no cuentan', () => {
    expect(unread([list[2]], null)).toBe(0);
  });
});
