import { tx } from './db.js';
import { priceLines } from './promos.js';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);
const notFound = () => new HttpError(404, 'No encontrado');

const str = (v, field, { required = true } = {}) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw bad(`Falta ${field}`);
  return s || null;
};
const num = (v, field, { min = 0, def } = {}) => {
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min) throw bad(`${field} inválido`);
  return n;
};
const int = (v, field, opts) => Math.round(num(v, field, opts));
const date = (v, field) => {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`${field} inválida`);
  return v;
};

const run = (stmt, ...a) => stmt.run(...a);

export function createApi(db) {
  const q = (sql) => db.prepare(sql);
  const productSql = `SELECT p.*, c.name AS category FROM products p
                      LEFT JOIN categories c ON c.id = p.category_id`;

  const getProduct = (id) => {
    const p = q(`${productSql} WHERE p.id = ?`).get(id);
    if (!p) throw notFound();
    return p;
  };
  const allPromos = () => q('SELECT * FROM promotions ORDER BY active DESC, id DESC').all();

  function productInput(b) {
    const category_id = b.category_id ? int(b.category_id, 'categoría') : null;
    if (category_id && !q('SELECT 1 FROM categories WHERE id=?').get(category_id)) throw bad('Categoría inexistente');
    return {
      name: str(b.name, 'nombre'),
      code: str(b.code, 'código', { required: false }),
      category_id,
      unit: str(b.unit, 'unidad', { required: false }) ?? 'u',
      cost: int(b.cost, 'costo', { def: 0 }),
      price: int(b.price, 'precio'),
      stock: num(b.stock, 'stock', { def: 0, min: -1e9 }),
      min_stock: num(b.min_stock, 'stock mínimo', { def: 0 }),
      active: b.active === false || b.active === 0 ? 0 : 1,
    };
  }

  function promoInput(b) {
    const kind = b.kind;
    if (!['percent', 'fixed', 'nxm'].includes(kind)) throw bad('Tipo de promoción inválido');
    const scope = b.scope ?? 'all';
    if (!['all', 'category', 'product'].includes(scope)) throw bad('Alcance inválido');
    const target_id = scope === 'all' ? null : int(b.target_id, 'destino');
    if (scope === 'category' && !q('SELECT 1 FROM categories WHERE id=?').get(target_id)) throw bad('Categoría inexistente');
    if (scope === 'product' && !q('SELECT 1 FROM products WHERE id=?').get(target_id)) throw bad('Producto inexistente');
    const out = {
      name: str(b.name, 'nombre'), kind, scope, target_id,
      value: 0, buy_qty: 0, pay_qty: 0,
      min_qty: num(b.min_qty, 'cantidad mínima', { def: 1 }),
      starts_on: date(b.starts_on, 'Fecha de inicio'),
      ends_on: date(b.ends_on, 'Fecha de fin'),
      active: b.active === false || b.active === 0 ? 0 : 1,
    };
    if (out.starts_on && out.ends_on && out.ends_on < out.starts_on) throw bad('La fecha de fin es anterior al inicio');
    if (kind === 'percent') {
      out.value = num(b.value, 'porcentaje');
      if (out.value <= 0 || out.value > 100) throw bad('El porcentaje debe estar entre 0 y 100');
    } else if (kind === 'fixed') {
      out.value = int(b.value, 'monto');
      if (out.value <= 0) throw bad('El monto debe ser mayor a 0');
    } else {
      out.buy_qty = int(b.buy_qty, 'llevás');
      out.pay_qty = int(b.pay_qty, 'pagás');
      if (out.pay_qty >= out.buy_qty || out.buy_qty < 2) throw bad('En NxM, "pagás" debe ser menor que "llevás"');
    }
    return out;
  }

  const cols = (o) => Object.keys(o);
  const insert = (table, o) =>
    Number(run(q(`INSERT INTO ${table} (${cols(o)}) VALUES (${cols(o).map(() => '?')})`), ...Object.values(o)).lastInsertRowid);
  const update = (table, id, o) => {
    const r = run(q(`UPDATE ${table} SET ${cols(o).map((c) => `${c}=?`)} WHERE id=?`), ...Object.values(o), id);
    if (!r.changes) throw notFound();
  };
  const unique = (fn) => {
    try { return fn(); } catch (e) {
      if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'Ya existe un registro con ese nombre o código');
      throw e;
    }
  };

  function quote(b) {
    if (!Array.isArray(b.items) || !b.items.length) throw bad('La venta no tiene productos');
    const lines = b.items.map((it) => {
      const product = getProduct(int(it.product_id, 'producto'));
      if (!product.active) throw bad(`"${product.name}" está inactivo`);
      return { product, qty: num(it.qty, 'cantidad', { min: 0.001 }) };
    });
    const priced = priceLines(lines, allPromos());
    const subtotal = priced.reduce((s, l) => s + l.gross, 0);
    const discount = priced.reduce((s, l) => s + l.discount, 0);
    return { priced, subtotal, discount, total: subtotal - discount };
  }

  const publicQuote = (r) => ({
    subtotal: r.subtotal, discount: r.discount, total: r.total,
    items: r.priced.map((l) => ({
      product_id: l.product.id, name: l.product.name, qty: l.qty,
      unit_price: l.unit_price, gross: l.gross, discount: l.discount, promo_name: l.promo_name,
    })),
  });

  function createSale(b) {
    const payment_method = str(b.payment_method, 'medio de pago', { required: false }) ?? 'efectivo';
    const r = quote(b);
    return tx(db, () => {
      const id = insert('sales', {
        customer: str(b.customer, 'cliente', { required: false }), payment_method,
        subtotal: r.subtotal, discount: r.discount, total: r.total,
      });
      for (const l of r.priced) {
        insert('sale_items', {
          sale_id: id, product_id: l.product.id, name: l.product.name, qty: l.qty,
          unit_price: l.unit_price, unit_cost: l.product.cost, discount: l.discount, promo_name: l.promo_name,
        });
        run(q('UPDATE products SET stock = stock - ? WHERE id = ?'), l.qty, l.product.id);
      }
      return getSale(id);
    });
  }

  function getSale(id) {
    const sale = q('SELECT * FROM sales WHERE id=?').get(id);
    if (!sale) throw notFound();
    return { ...sale, items: q('SELECT * FROM sale_items WHERE sale_id=?').all(id) };
  }

  function voidSale(id) {
    const sale = getSale(id);
    if (sale.voided) throw bad('La venta ya está anulada');
    tx(db, () => {
      run(q('UPDATE sales SET voided=1 WHERE id=?'), id);
      for (const it of sale.items)
        if (it.product_id) run(q('UPDATE products SET stock = stock + ? WHERE id=?'), it.qty, it.product_id);
    });
    return getSale(id);
  }

  function report(from, to) {
    const where = 'voided = 0 AND date(created_at) BETWEEN ? AND ?';
    const totals = q(`SELECT COUNT(*) AS sales, COALESCE(SUM(total),0) AS revenue, COALESCE(SUM(discount),0) AS discounts
                      FROM sales WHERE ${where}`).get(from, to);
    const profit = q(`SELECT COALESCE(SUM(si.qty*si.unit_price - si.discount - si.qty*si.unit_cost),0) AS profit
                      FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.${where}`).get(from, to).profit;
    const top = q(`SELECT si.name, SUM(si.qty) AS qty, SUM(si.qty*si.unit_price - si.discount) AS revenue
                   FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.${where}
                   GROUP BY si.name ORDER BY revenue DESC LIMIT 10`).all(from, to);
    const byPayment = q(`SELECT payment_method, COUNT(*) AS sales, SUM(total) AS total FROM sales
                         WHERE ${where} GROUP BY payment_method ORDER BY total DESC`).all(from, to);
    const lowStock = q(`${productSql} WHERE p.active=1 AND p.stock <= p.min_stock ORDER BY p.stock`).all();
    return { ...totals, profit: Math.round(profit), top, byPayment, lowStock };
  }

  const today = () => new Date().toLocaleDateString('sv-SE');
  const id = (m) => Number(m[1]);

  const routes = [
    ['GET', /^\/api\/categories$/, () => q('SELECT * FROM categories ORDER BY name').all()],
    ['POST', /^\/api\/categories$/, (_m, b) => unique(() => ({ id: insert('categories', { name: str(b.name, 'nombre') }) }))],
    ['DELETE', /^\/api\/categories\/(\d+)$/, (m) => { run(q('DELETE FROM categories WHERE id=?'), id(m)); return { ok: true }; }],

    ['GET', /^\/api\/products$/, (_m, _b, qs) => {
      const all = qs.get('all') === '1';
      return q(`${productSql} ${all ? '' : 'WHERE p.active=1'} ORDER BY p.name`).all();
    }],
    ['POST', /^\/api\/products$/, (_m, b) => unique(() => getProduct(insert('products', productInput(b))))],
    ['PUT', /^\/api\/products\/(\d+)$/, (m, b) => unique(() => { update('products', id(m), productInput(b)); return getProduct(id(m)); })],
    ['DELETE', /^\/api\/products\/(\d+)$/, (m) => {
      // Se desactiva en vez de borrar para conservar el historial de ventas.
      const r = run(q('UPDATE products SET active=0 WHERE id=?'), id(m));
      if (!r.changes) throw notFound();
      return { ok: true };
    }],
    ['POST', /^\/api\/products\/(\d+)\/stock$/, (m, b) => {
      const delta = num(b.delta, 'cantidad', { min: -1e9 });
      getProduct(id(m));
      run(q('UPDATE products SET stock = stock + ? WHERE id=?'), delta, id(m));
      return getProduct(id(m));
    }],

    ['GET', /^\/api\/promotions$/, () => allPromos()],
    ['POST', /^\/api\/promotions$/, (_m, b) => ({ id: insert('promotions', promoInput(b)) })],
    ['PUT', /^\/api\/promotions\/(\d+)$/, (m, b) => { update('promotions', id(m), promoInput(b)); return { ok: true }; }],
    ['DELETE', /^\/api\/promotions\/(\d+)$/, (m) => { run(q('DELETE FROM promotions WHERE id=?'), id(m)); return { ok: true }; }],

    ['POST', /^\/api\/sales\/quote$/, (_m, b) => publicQuote(quote(b))],
    ['POST', /^\/api\/sales$/, (_m, b) => createSale(b)],
    ['GET', /^\/api\/sales$/, (_m, _b, qs) =>
      q(`SELECT * FROM sales WHERE date(created_at) BETWEEN ? AND ? ORDER BY id DESC LIMIT 500`)
        .all(qs.get('from') || '0000-01-01', qs.get('to') || '9999-12-31')],
    ['GET', /^\/api\/sales\/(\d+)$/, (m) => getSale(id(m))],
    ['POST', /^\/api\/sales\/(\d+)\/void$/, (m) => voidSale(id(m))],

    ['GET', /^\/api\/report$/, (_m, _b, qs) => report(qs.get('from') || today(), qs.get('to') || today())],
  ];

  return async function handle(method, pathname, body, qs) {
    for (const [m, re, fn] of routes) {
      const match = m === method && re.exec(pathname);
      if (match) return fn(match, body ?? {}, qs);
    }
    throw notFound();
  };
}

export { HttpError };
