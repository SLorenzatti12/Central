// Date (o Date | null) pasa a string: así llegan las fechas por JSON.
export type Wire<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}
export class Offline extends Error {
  constructor() {
    super('offline');
  }
}

const REQUEST_MS = 10_000;
const AUDIO_MS = 30_000;
const TOKEN = 'central.token';
const ROLE = 'central.role';
const USER = 'central.user';

export function session(): { token: string; role: string; username: string } | null {
  const token = sessionStorage.getItem(TOKEN);
  const role = sessionStorage.getItem(ROLE);
  return token && role ? { token, role, username: sessionStorage.getItem(USER) ?? '' } : null;
}

export function logout(): void {
  const s = session();
  if (s) void fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${s.token}` } }).catch(() => {});
  sessionStorage.removeItem(TOKEN);
  sessionStorage.removeItem(ROLE);
  sessionStorage.removeItem(USER);
  window.dispatchEvent(new Event('central:logout'));
}

export async function api<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  init?: { rawBody?: Blob; contentType?: string },
): Promise<T> {
  const headers: Record<string, string> = {};
  const s = session();
  if (s) headers.Authorization = `Bearer ${s.token}`;
  let payload: BodyInit | undefined;
  if (init?.rawBody) {
    payload = init.rawBody;
    if (init.contentType) headers['Content-Type'] = init.contentType;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  let res: Response;
  try {
    // un servidor colgado no contesta nunca: pasado el límite es lo mismo que no tener conexión
    res = await fetch(`/api${path}`, { method, headers, body: payload, signal: AbortSignal.timeout(init?.rawBody ? AUDIO_MS : REQUEST_MS) });
  } catch {
    throw new Offline();
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) logout();
    throw new ApiError(res.status, data?.error ?? `http_${res.status}`);
  }
  return data as T;
}

// <audio src> no manda el bearer: se baja con fetch y se reproduce desde un blob.
export async function audioBlobUrl(url: string): Promise<string> {
  const res = await fetch(`/api${url}`, { headers: { Authorization: `Bearer ${session()?.token}` }, signal: AbortSignal.timeout(AUDIO_MS) });
  if (res.status === 401) logout();
  if (!res.ok) throw new ApiError(res.status, 'audio');
  return URL.createObjectURL(await res.blob());
}

export async function login(username: string, password: string): Promise<{ role: 'operator' | 'admin' }> {
  const r = await api<{ token: string; role: 'operator' | 'admin' }>('POST', '/auth/operator/login', { username, password });
  sessionStorage.setItem(TOKEN, r.token);
  sessionStorage.setItem(ROLE, r.role);
  sessionStorage.setItem(USER, username);
  return { role: r.role };
}

const ERRORS: Record<string, string> = {
  already_lifted: 'La sanción ya estaba levantada',
  reason_required: 'Indicá el motivo',
  not_found: 'No existe (puede que ya se haya resuelto)',
  not_pending: 'El pedido ya cambió de estado',
  movil_unavailable: 'El móvil ya no está libre',
  already_acked: 'Ya la atendió otro operador',
  alert_not_closable: 'La alerta ya estaba cerrada',
  outside_city: 'El punto está fuera de San Francisco',
};
export function errorText(e: unknown): string {
  if (e instanceof Offline) return 'Sin conexión';
  if (e instanceof ApiError) return ERRORS[e.code] ?? (e.status === 409 ? 'El pedido ya cambió de estado' : 'No se pudo completar la acción');
  return 'No se pudo completar la acción';
}
