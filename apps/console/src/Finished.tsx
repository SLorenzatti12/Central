import type { Live } from './live';
import { movilShort } from './movilStatus';
import { money, whenLabel } from './time';

const SHOWN = 20;

/** Últimos viajes finalizados con su importe final: para contestar un reclamo o decirle al chofer cuánto era. */
export function Finished({ live, now }: { live: Live; now: Date }) {
  const last = Object.values(live.finished).sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!)).slice(0, SHOWN);
  return (
    <section>
      <details>
        <summary>Últimos finalizados</summary>
        {last.length === 0 ? <p>Todavía no hay viajes finalizados</p> : (
          <div className="table-wrap">
            <table className="orders">
              <thead><tr><th>Fin</th><th>Móvil</th><th>Estimado</th><th>Final</th><th>Dirección</th></tr></thead>
              <tbody>{last.map((o) => (
                <tr key={o.id} className="order">
                  <td>{whenLabel(o.finishedAt!, now)}</td>
                  <td>{o.driverId && live.moviles[o.driverId] ? movilShort(live.moviles[o.driverId]!.label) : ''}</td>
                  <td>{money(o.fare)}</td>
                  <td>{o.finalFare === null ? 'Sin calcular' : <strong>{money(o.finalFare)}</strong>}{o.prepaid && ' (prepago)'}</td>
                  <td>{o.address}{o.destination && ` → ${o.destination}`}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </details>
    </section>
  );
}
