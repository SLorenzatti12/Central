import { describe, expect, it } from 'vitest';
import { measureTrack, metersBetween } from './track.js';

const LAT = 1 / 111_195; // ~1 m de latitud
const p = (sec: number, m: number) => ({ at: new Date(sec * 1000), lat: m * LAT, lon: 0 });

describe('measureTrack', () => {
  it('suma un recorrido normal, ida y vuelta', () => {
    const r = measureTrack([p(0, 0), p(10, 100), p(20, 200), p(30, 100)]);
    expect(r.meters).toBeCloseTo(300, 0);
    expect(r.gaps).toEqual([]);
  });
  it('parado no suma el baile del GPS, por más que dure', () => {
    expect(measureTrack(Array.from({ length: 60 }, (_, i) => p(i * 10, i % 2 ? 15 : 0))).meters).toBe(0);
  });
  it('avanzar despacio de a poco sí suma', () => {
    expect(measureTrack([p(0, 0), p(10, 12), p(20, 24), p(30, 36), p(40, 48)]).meters).toBeCloseTo(48, 0);
  });
  it('descarta un salto imposible aunque haya estado parado antes', () => {
    const r = measureTrack([p(0, 0), p(10, 0), p(20, 0), p(30, 0), p(40, 0), p(50, 5000), p(60, 100)]);
    expect(r.meters).toBeCloseTo(100, 0);
    expect(r.gaps).toEqual([]);
  });
  it('un corte de más de 45 s queda aparte, para medir por calle', () => {
    const r = measureTrack([p(0, 0), p(10, 100), p(100, 900), p(110, 1000)]);
    expect(r.meters).toBeCloseTo(200, 0);
    expect(r.gaps).toHaveLength(1);
    expect(metersBetween(...r.gaps[0]!)).toBeCloseTo(800, 0);
  });
  it('sin puntos o con uno solo no hay distancia', () => {
    expect(measureTrack([])).toEqual({ meters: 0, gaps: [] });
    expect(measureTrack([p(0, 5)])).toEqual({ meters: 0, gaps: [] });
  });
});
