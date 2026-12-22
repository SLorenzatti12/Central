export type LoginResult =
  | { ok: true; token: string; vehicleId: string }
  | { ok: false; chooseVehicle: { id: string; label: string }[] }
  | { ok: false; error: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

const TEXTS: Record<string, string> = {
  invalid_credentials: 'Usuario o contraseña incorrectos',
  vehicle_in_use: 'Ese auto ya está en uso',
  no_vehicle: 'No tenés autos habilitados, hablá con la central',
  vehicle_not_allowed: 'No estás habilitado para ese auto',
};

export function errorText(code: string): string {
  return TEXTS[code] ?? 'No se pudo iniciar sesión';
}

export async function login(
  base: string,
  username: string,
  password: string,
  vehicleId?: string,
  f: typeof fetch = fetch,
): Promise<LoginResult> {
  let res: Response;
  try {
    res = await f(`${base}/auth/driver/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, ...(vehicleId ? { vehicleId } : {}) }),
    });
  } catch {
    return { ok: false, error: 'Sin conexión con la central' };
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 200 && body.token) return { ok: true, token: body.token, vehicleId: body.vehicleId };
  if (body.error === 'choose_vehicle' && Array.isArray(body.vehicles)) {
    return {
      ok: false,
      chooseVehicle: body.vehicles.map((v: { id: string; label: string }) => ({ id: v.id, label: v.label })),
    };
  }
  return { ok: false, error: errorText(body.error ?? '') };
}

export async function api<T>(
  base: string,
  token: string,
  method: string,
  path: string,
  body?: unknown,
  f: typeof fetch = fetch,
): Promise<T> {
  const res = await f(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error');
  return data as T;
}
