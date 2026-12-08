import { bad, notFound, str, num, int, date, bool, unique } from '../http.js';
import { tx } from '../db.js';
import { UNITS, compatible, convert, convertPrice } from '../../public/units.js';
import { allowsUnit } from '../promos.js';
import { createImages } from '../images.js';
import { createCouriers } from '../couriers.js';

// Rutas del panel de gestión (solo admin). Se montan en /api/gestion.

export function adminRoutes(db, sales, auth, orders, r2) {
  const q = (sql) => db.prepare(sql);
  const { productSql, allPromos } = sales;
  const images = createImages(r2);
  const couriers = createCouriers(db);
  const withImage = (p) => ({ ...p, image_url: images.url(p.image_key) });
  const getProduct = (id) => withImage(sales.getProduct(id));
  const exists = (table, id) => !!q(`SELECT 1 FROM ${table} WHERE id=?`).get(id);

  const unitInput = (v) => {
    const unit = str(v, 'unidad', { required: false }) ?? 'u';
    if (!Object.hasOwn(UNITS, unit)) throw bad('Unidad inválida');
    return unit;
  };

  // El stock y el costo no se editan acá: se cargan con los ingresos de stock (POST /products/:id/stock).
  function productInput(b) {
    const category_id = b.category_id ? int(b.category_id, 'categoría') : null;
    if (category_id && !exists('categories', category_id)) throw bad('Categoría inexistente');
    return {
      name: str(b.name, 'nombre'),
      category_id,
      unit: unitInput(b.unit),
      price: int(b.price, 'precio'),
      min_stock: num(b.min_stock, 'stock mínimo', { def: 0 }),
      active: bool(b.active) ? 1 : 0,
    };
  }

  function promoInput(b) {
    const kind = b.kind;
    if (!['percent', 'fixed', 'nxm'].includes(kind)) throw bad('Tipo de promoción inválido');
    const scope = b.scope ?? 'all';
    if (!['all', 'category', 'product'].includes(scope)) throw bad('Alcance inválido');
    const target_id = scope === 'all' ? null : int(b.target_id, 'destino');
    if (scope === 'category' && !exists('categories', target_id)) throw bad('Categoría inexistente');
    if (scope === 'product') {
      const product = q('SELECT unit FROM products WHERE id=?').get(target_id);
      if (!product) throw bad('Producto inexistente');
      if (!allowsUnit(kind, product.unit)) throw bad('En productos por g o cm solo se puede usar descuento por porcentaje');
    }
    const out = {
      name: str(b.name, 'nombre'), kind, scope, target_id,
      value: 0, buy_qty: 0, pay_qty: 0,
      min_qty: num(b.min_qty, 'cantidad mínima', { def: 1 }),
      starts_on: date(b.starts_on, 'Fecha de inicio'),
      ends_on: date(b.ends_on, 'Fecha de fin'),
      active: bool(b.active) ? 1 : 0,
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
    Number(q(`INSERT INTO ${table} (${cols(o)}) VALUES (${cols(o).map(() => '?')})`).run(...Object.values(o)).lastInsertRowid);
  const update = (table, id, o) => {
    const r = q(`UPDATE ${table} SET ${cols(o).map((c) => `${c}=?`)} WHERE id=?`).run(...Object.values(o), id);
    if (!r.changes) throw notFound();
  };

  function report(from, to) {
    const where = 'voided = 0 AND date(created_at) BETWEEN ? AND ?';
    const totals = q(`SELECT COUNT(*) AS sales, COALESCE(SUM(total),0) AS revenue, COALESCE(SUM(discount),0) AS discounts,
                      COALESCE(SUM(shipping),0) AS shipping
                      FROM sales WHERE ${where}`).get(from, to);
    // products: lo cobrado por productos (sin envío); cost: lo que costaron al último ingreso de stock.
    // no_cost: líneas vendidas sin costo cargado (su ganancia figura como si costaran 0).
    const items = q(`SELECT COALESCE(SUM(si.qty*si.unit_price - si.discount),0) AS products,
                     COALESCE(SUM(si.qty*si.unit_cost),0) AS cost, COALESCE(SUM(si.unit_cost = 0),0) AS no_cost
                     FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.${where}`).get(from, to);
    const top = q(`SELECT si.name, si.unit, SUM(si.qty) AS qty, SUM(si.qty*si.unit_price - si.discount) AS revenue,
                   SUM(si.qty*si.unit_cost) AS cost
                   FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.${where}
                   GROUP BY si.name, si.unit ORDER BY revenue DESC LIMIT 10`).all(from, to)
      .map((t) => ({ ...t, cost: Math.round(t.cost) }));
    const byPayment = q(`SELECT payment_method, COUNT(*) AS sales, SUM(total) AS total FROM sales
                         WHERE ${where} GROUP BY payment_method ORDER BY total DESC`).all(from, to);
    const lowStock = q(`${productSql} WHERE p.active=1 AND p.stock <= p.min_stock ORDER BY p.stock`).all();
    const cost = Math.round(items.cost);
    return {
      ...totals, products: Math.round(items.products), cost, profit: Math.round(items.products) - cost,
      no_cost: items.no_cost, top, byPayment, lowStock,
    };
  }

  const today = () => new Date().toLocaleDateString('sv-SE');

  // Listado paginado: { rows, total, page, pages }. ?size= lo elige el panel según la pantalla (máx. 50).
  function paginate(query, from, where, args, order) {
    const size = Math.min(50, Math.max(1, Math.floor(Number(query.get('size'))) || 20));
    const total = q(`SELECT COUNT(*) AS n FROM ${from} ${where}`).get(...args).n;
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(query.get('page'))) || 1));
    const rows = q(`SELECT * FROM ${from} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
    return { rows, total, page, pages };
  }

  return [
    ['GET', '/categories', () => q('SELECT * FROM categories ORDER BY name').all()],
    ['POST', '/categories', ({ body }) => unique(() => ({ id: insert('categories', { name: str(body.name, 'nombre') }) }))],
    ['DELETE', '/categories/:id', ({ params }) => { q('DELETE FROM categories WHERE id=?').run(params.id); return { ok: true }; }],

    ['GET', '/products', ({ query }) =>
      q(`${productSql} ${query.get('all') === '1' ? '' : 'WHERE p.active=1'} ORDER BY p.name`).all().map(withImage)],

    ['GET', '/config', () => ({ images: images.enabled })],
    // 1) Pide una URL firmada para que el navegador suba la foto directo a R2.
    ['POST', '/products/:id/image-upload', ({ params, body }) => {
      getProduct(params.id);
      return images.uploadUrl('products', params.id, body);
    }],
    // 2) Confirma la subida: verifica que el archivo exista y lo asigna al producto.
    ['PUT', '/products/:id/image', async ({ params, body }) => {
      const old = getProduct(params.id).image_key;
      const key = await images.confirm('products', params.id, body.key);
      q('UPDATE products SET image_key=? WHERE id=?').run(key, params.id);
      if (old && old !== key) images.remove(old);
      return getProduct(params.id);
    }],
    ['DELETE', '/products/:id/image', ({ params }) => {
      const old = getProduct(params.id).image_key;
      q('UPDATE products SET image_key=NULL WHERE id=?').run(params.id);
      images.remove(old);
      return getProduct(params.id);
    }],
    ['POST', '/products', ({ body }) => unique(() => getProduct(insert('products', productInput(body))))],
    ['PUT', '/products/:id', ({ params, body }) => {
      const input = productInput(body);
      const old = getProduct(params.id);
      tx(db, () => {
        update('products', params.id, input);
        // Al pasar de g a kg o de cm a m (o al revés) se convierten el stock y el costo.
        if (old.unit !== input.unit && compatible(old.unit).includes(input.unit))
          q('UPDATE products SET stock=?, cost=? WHERE id=?')
            .run(convert(old.stock, old.unit, input.unit), Math.round(convertPrice(old.cost, old.unit, input.unit)), params.id);
      });
      return getProduct(params.id);
    }],
    ['DELETE', '/products/:id', ({ params }) => {
      // Se desactiva en vez de borrar para conservar el historial de ventas.
      if (!q('UPDATE products SET active=0 WHERE id=?').run(params.id).changes) throw notFound();
      return { ok: true };
    }],
    // Ingreso de mercadería (suma stock y fija el costo, que pasa a ser el de este ingreso)
    // o ajuste manual (suma o resta, sin costo: roturas, recuentos…).
    // delta y cost vienen en `unit` (por defecto, la del producto); se guardan en la del producto.
    ['POST', '/products/:id/stock', ({ params, body }) => {
      const p = getProduct(params.id);
      const kind = body.kind ?? 'ingreso';
      if (!['ingreso', 'ajuste'].includes(kind)) throw bad('Tipo de movimiento inválido');
      const unit = body.unit ?? p.unit;
      if (!compatible(p.unit).includes(unit)) throw bad('Unidad inválida');
      const delta = num(body.delta, 'cantidad', { min: -1e9 });
      if (!delta) throw bad('La cantidad no puede ser 0');
      const note = str(body.note, 'nota', { required: false, max: 300 });
      let unit_cost = null;
      if (kind === 'ingreso') {
        if (delta < 0) throw bad('En un ingreso la cantidad debe ser positiva');
        unit_cost = Math.round(convertPrice(int(body.cost, 'costo'), unit, p.unit));
      }
      tx(db, () => {
        sales.moveStock(p.id, delta, unit, { kind, unit_cost, note });
        if (unit_cost !== null) q('UPDATE products SET cost=? WHERE id=?').run(unit_cost, p.id);
      });
      return getProduct(params.id);
    }],
    ['GET', '/products/:id/stock', ({ params, query }) => {
      getProduct(params.id);
      const { rows, ...rest } = paginate(query, 'stock_movements', 'WHERE product_id=?', [params.id], 'id DESC');
      return { movements: rows, ...rest };
    }],

    ['GET', '/promotions', () => allPromos()],
    ['POST', '/promotions', ({ body }) => ({ id: insert('promotions', promoInput(body)) })],
    ['PUT', '/promotions/:id', ({ params, body }) => { update('promotions', params.id, promoInput(body)); return { ok: true }; }],
    ['DELETE', '/promotions/:id', ({ params }) => { q('DELETE FROM promotions WHERE id=?').run(params.id); return { ok: true }; }],

    ['POST', '/sales/quote', ({ body }) => sales.publicQuote(sales.quote(body.items))],
    ['POST', '/sales', ({ body }) => sales.createSale(body)],
    // Listado paginado del período: { sales, total, page, pages }.
    ['GET', '/sales', ({ query }) => {
      const range = [query.get('from') || '0000-01-01', query.get('to') || '9999-12-31'];
      const { rows, ...rest } = paginate(query, 'sales', 'WHERE date(created_at) BETWEEN ? AND ?', range, 'id DESC');
      return { sales: rows, ...rest };
    }],
    ['GET', '/sales/:id', ({ params }) => sales.getSale(params.id)],
    ['POST', '/sales/:id/void', ({ params }) => sales.voidSale(params.id)],

    ['GET', '/report', ({ query }) => report(query.get('from') || today(), query.get('to') || today())],

    ['GET', '/orders', ({ query }) => orders.page({ status: query.get('status') || undefined, page: query.get('page') })],
    ['GET', '/orders/counts', () => orders.counts()],
    ['POST', '/orders/:id/ready', ({ params }) => orders.markReady(params.id)],
    ['PUT', '/orders/:id/courier', ({ params, body }) => orders.setCourier(params.id, body.courier_id)],
    ['PUT', '/orders/:id/shipping', ({ params, body }) => orders.setShipping(params.id, body.shipping)],
    ['POST', '/orders/:id/deliver', ({ params, body }) => orders.deliver(params.id, body)],
    ['POST', '/orders/:id/cancel', ({ params }) => orders.cancel(params.id)],
    ['GET', '/settings', () => ({ reserva_dias: orders.reservaDias() })],
    ['PUT', '/settings', ({ body }) => orders.setReservaDias(body.reserva_dias)],

    // Cadetes propios. La baja deja sin cadete a las reservas abiertas que tenía.
    ['GET', '/couriers', () => couriers.list()],
    ['POST', '/couriers', ({ body }) => couriers.create(body)],
    ['PUT', '/couriers/:id', ({ params, body }) => couriers.update(params.id, body)],
    ['DELETE', '/couriers/:id', ({ params }) => couriers.remove(params.id)],

    ['GET', '/customers', () =>
      q(`SELECT id, email, name, phone, address, created_at FROM users WHERE role='customer' ORDER BY name`).all()],
    ['POST', '/customers/:id/password', async ({ params, body }) => {
      if (!q(`SELECT 1 FROM users WHERE id=? AND role='customer'`).get(params.id)) throw notFound();
      await auth.setPassword(params.id, body.password);
      return { ok: true };
    }],
  ];
}
