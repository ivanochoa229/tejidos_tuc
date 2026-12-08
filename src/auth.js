import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError, bad, str } from './http.js';

const scryptAsync = promisify(scrypt);
const SESSION_DAYS = 30;
export const SESSION_MAX_AGE = SESSION_DAYS * 24 * 3600;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash, 'base64');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

// Hash fijo para que un email inexistente tarde lo mismo que uno existente.
const DUMMY_HASH = await hashPassword('dummy-password');

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export const email = (v) => {
  const e = str(v, 'email', { max: 254 })?.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad('Email inválido');
  return e;
};
export const password = (v) => {
  if (typeof v !== 'string' || v.length < 8) throw bad('La contraseña debe tener al menos 8 caracteres');
  if (v.length > 200) throw bad('La contraseña es demasiado larga');
  return v;
};

// Celular opcional: se guarda como lo escribió, pero tiene que tener entre 6 y 15 dígitos.
export const phone = (v) => {
  const p = str(v, 'celular', { required: false, max: 30 });
  if (p && !/^\+?[\d\s().-]+$/.test(p)) throw bad('Celular inválido');
  const digits = p?.replace(/\D/g, '').length ?? 0;
  if (p && (digits < 6 || digits > 15)) throw bad('Celular inválido');
  return p;
};

// Dirección opcional, en texto libre: calle, número, barrio, ciudad y alguna referencia.
// Puede traer el enlace de Google Maps si se copió de ahí (por eso el largo).
export const address = (v) => str(v, 'dirección', { required: false, max: 300 });

// imageUrl convierte avatar_key en la URL pública de la foto (null si no hay R2).
export const publicUser = (u, imageUrl = () => null) => u && {
  id: u.id, email: u.email, name: u.name, phone: u.phone, address: u.address, role: u.role, avatar_url: imageUrl(u.avatar_key),
};

export function createAuth(db) {
  const q = (sql) => db.prepare(sql);

  async function createUser({ email: e, password: p, name, phone: ph, role = 'customer' }) {
    const hash = await hashPassword(password(p));
    try {
      const { lastInsertRowid } = q('INSERT INTO users (email, name, phone, password_hash, role) VALUES (?,?,?,?,?)')
        .run(email(e), str(name, 'nombre', { max: 100 }), phone(ph), hash, role);
      return publicUser(getUser(Number(lastInsertRowid)));
    } catch (err) {
      if (/UNIQUE/.test(err.message)) throw new HttpError(409, 'Ya existe una cuenta con ese email');
      throw err;
    }
  }

  const getUser = (id) => q('SELECT * FROM users WHERE id=?').get(id) ?? null;

  // Datos que el usuario edita desde "Mi perfil" (lo que no viene, queda como estaba). Cambiar el email (con el que se ingresa)
  // pide la contraseña actual, por si alguien encuentra la sesión abierta.
  async function updateProfile(userId, { email: e, phone: ph, address: addr, current_password }) {
    const user = getUser(userId);
    if (!user) throw new HttpError(404, 'No encontrado');
    const newEmail = e === undefined ? user.email : email(e);
    if (newEmail !== user.email && !(await verifyPassword(String(current_password ?? ''), user.password_hash)))
      throw new HttpError(403, 'Para cambiar el email, ingresá tu contraseña actual');
    try {
      q('UPDATE users SET email=?, phone=?, address=? WHERE id=?').run(newEmail,
        ph === undefined ? user.phone : phone(ph), addr === undefined ? user.address : address(addr), userId);
    } catch (err) {
      if (/UNIQUE/.test(err.message)) throw new HttpError(409, 'Ya existe una cuenta con ese email');
      throw err;
    }
    return getUser(userId);
  }

  const setAvatar = (userId, key) => q('UPDATE users SET avatar_key=? WHERE id=?').run(key, userId);

  async function setPassword(userId, p) {
    const r = q('UPDATE users SET password_hash=? WHERE id=?').run(await hashPassword(password(p)), userId);
    if (!r.changes) throw new HttpError(404, 'No encontrado');
    q('DELETE FROM sessions WHERE user_id=?').run(userId); // cierra sesiones abiertas
  }

  async function checkCredentials(e, p) {
    const user = typeof e === 'string' ? q('SELECT * FROM users WHERE email=?').get(e.trim().toLowerCase()) : null;
    const ok = await verifyPassword(String(p ?? ''), user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok) throw new HttpError(401, 'Email o contraseña incorrectos');
    return user;
  }

  function createSession(userId) {
    const token = randomBytes(32).toString('base64url');
    q('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)')
      .run(sha256(token), userId, Date.now() + SESSION_MAX_AGE * 1000);
    return token;
  }

  const userFromToken = (token) => token
    ? q(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now()) ?? null
    : null;

  const deleteSession = (token) => token && q('DELETE FROM sessions WHERE token_hash=?').run(sha256(token));

  return { createUser, getUser, updateProfile, setAvatar, setPassword, checkCredentials, createSession, userFromToken, deleteSession };
}

// Límite de intentos por clave (IP) en una ventana de tiempo.
export function createLimiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { count: 1, reset: now + windowMs }); return; }
    if (++h.count > max) throw new HttpError(429, 'Demasiados intentos. Probá de nuevo en unos minutos.');
  };
}

export const requireUser = (ctx) => {
  if (!ctx.user) throw new HttpError(401, 'Tenés que iniciar sesión');
};
export const requireAdmin = (ctx) => {
  requireUser(ctx);
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'No tenés permiso');
};
