import { afterEach, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { EMPTY, type Live } from './live';
import { MapView } from './MapView';

// jsdom no soporta los renderers vectoriales de Leaflet: se reemplazan por stubs que exponen las props que importan.
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TileLayer: () => null,
  Polygon: () => null,
  CircleMarker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Tooltip: ({ children }: { children: React.ReactNode }) => <span className="leaflet-tooltip">{children}</span>,
  useMapEvents: () => null,
  Polyline: ({ pathOptions }: { pathOptions: { className: string } }) => <i className={pathOptions.className} />,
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
