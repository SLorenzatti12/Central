// hourCycle h23: con hour12:false algunos motores muestran 24:xx / 07 en vez de 19.
const f = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString('es-AR', { hourCycle: 'h23', ...o });
export const hhmm = (iso: string) => f(iso, { hour: '2-digit', minute: '2-digit' });
export const hhmmss = (iso: string) => f(iso, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const dateTime = (iso: string) => f(iso, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** Metros a "1,3 km"; sin dato, vacío. */
export const km = (m: number | null) => (m == null ? '' : `${(Math.round(m / 100) / 10).toFixed(1).replace('.', ',')} km`);
/** Hora si es de hoy; si no, "dd/mm hh:mm". */
export const whenLabel = (iso: string, now: Date) =>
  new Date(iso).toDateString() === now.toDateString() ? hhmm(iso) : `${f(iso, { day: '2-digit', month: '2-digit' })} ${hhmm(iso)}`;
