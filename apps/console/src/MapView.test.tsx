import { afterEach, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { EMPTY, type Live } from './live';
import { MapView } from './MapView';

const map = vi.hoisted(() => ({ setView: vi.fn() }));
// jsdom no soporta los renderers vectoriales de Leaflet: se reemplazan por stubs que exponen las props que importan.
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TileLayer: () => null,
  Polygon: () => null,
  CircleMarker: ({ children, pathOptions }: { children?: React.ReactNode; pathOptions: { fillColor?: string } }) => <div data-fill={pathOptions.fillColor}>{children}</div>,
  Tooltip: ({ children }: { children: React.ReactNode }) => <span className="leaflet-tooltip">{children}</span>,
  useMapEvents: () => null,
  useMap: () => map,
  Polyline: ({ className }: { className: string }) => <i className={className} />,
  Marker: ({ icon, children }: { icon: { options: { className: string; html: string } }; children?: React.ReactNode }) => (
    <div className={icon.options.className}><b dangerouslySetInnerHTML={{ __html: icon.options.html }} />{children}</div>
  ),
}));
vi.mock('./api', () => ({ api: vi.fn(() => Promise.resolve({ centralZone: [] })) }));
afterEach(() => vi.clearAllMocks());

const order = (p: object) => ({ id: 'o1', status: 'manual', address: 'Dante Alighieri 1320', pickup: { lat: -31.43, lon: -62.08 }, driverId: null, ...p });
const movil = (withFix: boolean) => ({ driverId: 'd1', label: '12', connected: true, signal: true, state: 'busy', sanctioned: false, lastFix: withFix ? { pos: { lat: -31.44, lon: -62.09 } } : null });
const mk = (o: object, m?: object): Live => ({ ...EMPTY, orders: { o1: o } as never, moviles: m ? ({ d1: m } as never) : {} });

it('pedido manual: casita verde con la dirección visible', () => {
  const { container } = render(<MapView live={mk(order({}))} />);
  expect(container.querySelector('.order-house')).not.toBeNull();
  expect(container.querySelector('.order-house')?.innerHTML).toContain('#16a34a');
  expect(container.querySelector('.leaflet-tooltip')?.textContent).toBe('Dante Alighieri 1320');
});

it('móvil con alerta: en rojo; "Ver en el mapa" centra en su posición', () => {
  const live = mk(order({}), { ...movil(true), alert: true });
  const { container, rerender } = render(<MapView live={live} />);
  expect(container.querySelector('[data-fill="#dc2626"]')?.textContent).toBe('12');
  expect(map.setView).not.toHaveBeenCalled();
  rerender(<MapView live={live} focus={{ lat: 1, lon: 2 }} />);
  expect(map.setView).toHaveBeenCalledWith([1, 2], 16);
});

it('pedido no manual: casita gris', () => {
  const { container } = render(<MapView live={mk(order({ status: 'on_board' }))} />);
  expect(container.querySelector('.order-house')?.innerHTML).toContain('#6b7280');
});

it('línea móvil→pedido sólo en assigned/en_route con posición', () => {
  const a = render(<MapView live={mk(order({ status: 'assigned', driverId: 'd1' }), movil(true))} />);
  expect(a.container.querySelector('.movil-line')).not.toBeNull();
  a.unmount();
  const b = render(<MapView live={mk(order({ status: 'on_board', driverId: 'd1' }), movil(true))} />);
  expect(b.container.querySelector('.movil-line')).toBeNull();
  b.unmount();
  const c = render(<MapView live={mk(order({ status: 'assigned', driverId: 'd1' }), movil(false))} />);
  expect(c.container.querySelector('.movil-line')).toBeNull();
});
