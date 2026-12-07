// Errores HTTP y validación de entrada compartidos por todas las rutas.

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (m) => new HttpError(400, m);
export const notFound = () => new HttpError(404, 'No encontrado');

export const str = (v, field, { required = true, max = 200 } = {}) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw bad(`Falta ${field}`);
  if (s.length > max) throw bad(`${field} es demasiado largo`);
  return s || null;
};
export const num = (v, field, { min = 0, def } = {}) => {
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  // Acepta coma decimal ("1,5"): es lo que escribe el teclado del celular en español.
  const n = Number(typeof v === 'string' ? v.trim().replace(',', '.') : v);
  if (!Number.isFinite(n) || n < min) throw bad(`${field} inválido`);
  return n;
};
export const int = (v, field, opts) => Math.round(num(v, field, opts));
export const date = (v, field) => {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`${field} inválida`);
  return v;
};
export const bool = (v) => !(v === false || v === 0 || v === '0');

// Convierte violaciones de UNIQUE en un 409 legible.
export function unique(fn, message = 'Ya existe un registro con ese nombre') {
  try { return fn(); } catch (e) {
    if (/UNIQUE/.test(e.message)) throw new HttpError(409, message);
    throw e;
  }
}
