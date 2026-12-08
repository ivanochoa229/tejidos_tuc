import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Dinero: siempre en centavos (enteros). Cantidades: REAL (se venden metros, etc.).
// Cada migración se aplica una sola vez, en orden (PRAGMA user_version).
const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT UNIQUE,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    unit TEXT NOT NULL DEFAULT 'u',
    cost INTEGER NOT NULL DEFAULT 0,
    price INTEGER NOT NULL,
    stock REAL NOT NULL DEFAULT 0,
    min_stock REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );
  -- kind: percent (value = %), fixed (value = centavos por unidad), nxm (buy_qty x pay_qty)
  CREATE TABLE IF NOT EXISTS promotions (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('percent','fixed','nxm')),
    value REAL NOT NULL DEFAULT 0,
    buy_qty INTEGER NOT NULL DEFAULT 0,
    pay_qty INTEGER NOT NULL DEFAULT 0,
    min_qty REAL NOT NULL DEFAULT 1,
    scope TEXT NOT NULL CHECK (scope IN ('all','category','product')),
    target_id INTEGER,
    starts_on TEXT,
    ends_on TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    customer TEXT,
    payment_method TEXT NOT NULL DEFAULT 'efectivo',
    subtotal INTEGER NOT NULL,
    discount INTEGER NOT NULL,
    total INTEGER NOT NULL,
    voided INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY,
    sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    qty REAL NOT NULL,
    unit_price INTEGER NOT NULL,
    unit_cost INTEGER NOT NULL DEFAULT 0,
    discount INTEGER NOT NULL DEFAULT 0,
    promo_name TEXT
  );`,

  `CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    phone TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','customer')),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);`,

  // Reservas: el stock se descuenta al reservar y vuelve si se cancela o vence.
  `CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  INSERT INTO settings (key, value) VALUES ('reserva_dias', '3');
  CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pendiente'
      CHECK (status IN ('pendiente','lista','entregada','cancelada','vencida')),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    expires_at TEXT NOT NULL,
    subtotal INTEGER NOT NULL,
    discount INTEGER NOT NULL,
    total INTEGER NOT NULL,
    note TEXT,
    sale_id INTEGER REFERENCES sales(id)
  );
  CREATE INDEX orders_status ON orders(status);
  CREATE INDEX orders_user ON orders(user_id);
  CREATE TABLE order_items (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    qty REAL NOT NULL,
    unit_price INTEGER NOT NULL,
    discount INTEGER NOT NULL DEFAULT 0,
    promo_name TEXT
  );`,

  // Foto del producto: clave del objeto en R2.
  `ALTER TABLE products ADD COLUMN image_key TEXT;`,

  // Se elimina el código de producto y las unidades pasan a ser una lista fija (u, g, kg, cm, m).
  // La columna code es UNIQUE, así que SQLite obliga a reconstruir la tabla.
  `CREATE TABLE products_new (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    unit TEXT NOT NULL DEFAULT 'u' CHECK (unit IN ('u','g','kg','cm','m')),
    cost INTEGER NOT NULL DEFAULT 0,
    price INTEGER NOT NULL,
    stock REAL NOT NULL DEFAULT 0,
    min_stock REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    image_key TEXT
  );
  INSERT INTO products_new
    SELECT id, name, category_id,
      CASE
        WHEN lower(trim(unit)) IN ('g','gr','grs','gramo','gramos') THEN 'g'
        WHEN lower(trim(unit)) IN ('kg','kgs','kilo','kilos') THEN 'kg'
        WHEN lower(trim(unit)) IN ('cm','cms','centimetro','centimetros','centímetro','centímetros') THEN 'cm'
        WHEN lower(trim(unit)) IN ('m','mt','mts','metro','metros') THEN 'm'
        ELSE 'u'
      END,
      cost, price, stock, min_stock, active, image_key
    FROM products;
  DROP TABLE products;
  ALTER TABLE products_new RENAME TO products;
  -- Cada línea recuerda en qué unidad se cargó, por si el producto cambia de g a kg.
  ALTER TABLE sale_items ADD COLUMN unit TEXT NOT NULL DEFAULT 'u';
  ALTER TABLE order_items ADD COLUMN unit TEXT NOT NULL DEFAULT 'u';
  UPDATE sale_items SET unit = COALESCE((SELECT unit FROM products WHERE id = product_id), 'u');
  UPDATE order_items SET unit = COALESCE((SELECT unit FROM products WHERE id = product_id), 'u');`,

  // Costo de envío cobrado junto con la venta (en centavos, ya sumado al total).
  `ALTER TABLE sales ADD COLUMN shipping INTEGER NOT NULL DEFAULT 0;`,

  // Envío anotado en la reserva al avisarle al cliente; se propone al entregarla.
  `ALTER TABLE orders ADD COLUMN shipping INTEGER NOT NULL DEFAULT 0;`,

  // Historial de stock: cada cambio queda registrado. El stock y el costo del producto ya no se
  // editan a mano: el costo es el del último ingreso.
  // qty, unit_cost y stock_after están en la unidad que tenía el producto en ese momento (unit).
  `CREATE TABLE stock_movements (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    kind TEXT NOT NULL CHECK (kind IN ('inicial','ingreso','ajuste','venta','anulacion',
                                       'reserva','reserva_cancelada','reserva_vencida')),
    qty REAL NOT NULL,
    unit TEXT NOT NULL,
    unit_cost INTEGER,
    stock_after REAL NOT NULL,
    sale_id INTEGER REFERENCES sales(id) ON DELETE SET NULL,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    note TEXT
  );
  CREATE INDEX stock_movements_product ON stock_movements(product_id, id);
  INSERT INTO stock_movements (product_id, kind, qty, unit, unit_cost, stock_after)
    SELECT id, 'inicial', stock, unit, cost, stock FROM products WHERE stock <> 0;`,

  // Foto de perfil del usuario: clave del objeto en R2.
  `ALTER TABLE users ADD COLUMN avatar_key TEXT;`,

  // Dirección del cliente (texto libre, opcional) y forma de entrega de cada reserva.
  // La reserva guarda su propia copia de la dirección: si después el cliente la cambia
  // en el perfil, las reservas anteriores siguen mostrando adónde se mandaron.
  `ALTER TABLE users ADD COLUMN address TEXT;
  ALTER TABLE orders ADD COLUMN delivery TEXT NOT NULL DEFAULT 'retiro' CHECK (delivery IN ('retiro','envio'));
  ALTER TABLE orders ADD COLUMN address TEXT;`,

  // Cadetes propios. Se dan de baja (active=0) en vez de borrarse: las reservas ya hechas siguen
  // mostrando quién las llevó. Una reserva con envío la lleva un cadete propio (courier_id) o una
  // cadetería externa (courier_external), que se coordina fuera de la app.
  `CREATE TABLE couriers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    note TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  ALTER TABLE orders ADD COLUMN courier_id INTEGER REFERENCES couriers(id);
  ALTER TABLE orders ADD COLUMN courier_external INTEGER NOT NULL DEFAULT 0;`,
];

export function openDb(path = './data/tejidos.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // Las claves foráneas se activan después de migrar: reconstruir una tabla con ellas activas
  // dispararía los ON DELETE de las tablas que la referencian.
  // Si otro proceso (p. ej. un visor de SQLite) tiene la base ocupada, espera hasta 5 s antes de fallar.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;');
  const { user_version } = db.prepare('PRAGMA user_version').get();
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    tx(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
