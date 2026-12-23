import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Finished } from './Finished';
import { EMPTY, type Live } from './live';

const o = (id: string, min: number, extra = {}) => ({ id, finishedAt: new Date(2026, 0, 1, 12, min).toISOString(), driverId: 'd1', address: `Calle ${id}`, destination: null, fare: null, finalFare: null, meterFare: null, prepaid: false, ...extra });
const live = (...os: { id: string }[]): Live => ({ ...EMPTY, moviles: { d1: { label: 'Auto 7 · Juan' } } as never, finished: Object.fromEntries(os.map((x) => [x.id, x])) as never });
const rows = () => screen.getAllByRole('row', { hidden: true }).slice(1).map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent!.replace(/\u00a0/g, ' ')));

it('muestra el último primero, con estimado, tickera y GPS', () => {
  render(<Finished now={new Date(2026, 0, 1, 13)} live={live(o('A', 1), o('B', 5, { destination: 'Terminal', fare: 6270, finalFare: 7370, meterFare: 7400, prepaid: true }))} />);
  expect(rows()).toEqual([
    ['12:05', 'Auto 7', '$ 6.270', '$ 7.400', '$ 7.370 (prepago)', 'Calle B → Terminal'],
    ['12:01', 'Auto 7', '', '', 'Sin calcular', 'Calle A'],
  ]);
});

it('muestra sólo los últimos 20, y avisa si no hay', () => {
  const { rerender } = render(<Finished now={new Date()} live={live(...Array.from({ length: 25 }, (_, i) => o(String(i), i)))} />);
  expect(rows()).toHaveLength(20);
  rerender(<Finished now={new Date()} live={EMPTY} />);
  expect(screen.getByText('Todavía no hay viajes finalizados')).toBeInTheDocument();
});
