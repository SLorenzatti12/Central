import type { Live } from './live';
import { movilShort } from './movilStatus';
import { money, whenLabel } from './time';

const SHOWN = 20;

/** Últimos viajes finalizados con el estimado, lo que marcó la tickera (lo cobrado, si el chofer lo cargó) y el cálculo por GPS, de referencia ante un reclamo. */
export function Finished({ live, now }: { live: Live; now: Date }) {
  const last = Object.values(live.finished).sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!)).slice(0, SHOWN);
  return (
    <section className="block" aria-label="Últimos finalizados">
      {last.length === 0 ? <p className="empty">Todavía no hay viajes finalizados</p> : (
        <div className="table-wrap">
          <table className="orders">
            <thead><tr><th>Fin</th><th>Móvil</th><th>Estimado</th><th title="Lo cobrado, si el chofer lo cargó al finalizar">Tickera</th><th title="Referencia: se cobra lo que marca la tickera">Según GPS</th><th>Dirección</th></tr></thead>
            <tbody>{last.map((o) => (
              <tr key={o.id} className="order">
                <td>{whenLabel(o.finishedAt!, now)}</td>
                <td>{o.driverId && live.moviles[o.driverId] ? movilShort(live.moviles[o.driverId]!.label) : ''}</td>
                <td>{money(o.fare)}</td>
                <td>{money(o.meterFare)}</td>
                <td>{o.finalFare === null ? 'Sin calcular' : money(o.finalFare)}{o.prepaid && ' (prepago)'}</td>
                <td>{o.address}{o.destination && ` → ${o.destination}`}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
