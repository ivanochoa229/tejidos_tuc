import { tx } from './db.js';
import { convertPrice } from '../public/units.js';
import { splitAddress } from '../public/lib.js';
import { HttpError, bad, notFound, str, int } from './http.js';
import { address as parseAddress } from './auth.js';

export const ACTIVE = ['pendiente', 'lista'];
const MAX_ACTIVE_PER_CUSTOMER = 5;
const MAX_ITEMS = 50;
export const DELIVERY = ['retiro', 'envio'];

// Reservas hechas por clientes desde el catálogo.
export function createOrders(db, sales) {
  const q = (sql) => db.prepare(sql);

  const getSetting = (key) => q('SELECT value FROM settings WHERE key=?').get(key)?.value;
  const reservaDias = () => Number(getSetting('reserva_dias')) || 3;
  const expiryFromNow = () => q(`SELECT datetime('now','localtime', ?) AS t`).get(`+${reservaDias()} days`).t;

  const orderSql = `SELECT o.*, u.name AS customer_name, u.email AS customer_email, u.phone AS customer_phone,
                           c.name AS courier_name, c.phone AS courier_phone
                    FROM orders o JOIN users u ON u.id = o.user_id LEFT JOIN couriers c ON c.id = o.courier_id`;
  // Dirección para un envío: hace falta, y con algo más que un enlace de Maps, que solo trae coordenadas.
  const shippingAddress = (address) => {
    if (!address) throw bad('Falta la dirección de envío');
    if (!splitAddress(address).text) throw bad('Escribí también la calle y el número');
    return address;
  };

  const withItems = (o) => o && { ...o, items: q('SELECT * FROM order_items WHERE order_id=?').all(o.id) };

  function getOrder(id) {
    const o = withItems(q(`${orderSql} WHERE o.id=?`).get(id));
    if (!o) throw notFound();
    return o;
  }

  // kind: 'reserva_cancelada' o 'reserva_vencida'.
  const restock = (order, kind) => {
    for (const it of order.items)
      if (it.product_id) sales.moveStock(it.product_id, it.qty, it.unit, { kind, order_id: order.id });
  };

  function create(userId, body) {
    if (Array.isArray(body.items) && body.items.length > MAX_ITEMS) throw bad('Demasiados productos en una reserva');
    const active = q(`SELECT COUNT(*) AS n FROM orders WHERE user_id=? AND status IN ('pendiente','lista')`).get(userId).n;
    if (active >= MAX_ACTIVE_PER_CUSTOMER) throw bad('Tenés demasiadas reservas abiertas. Retirá o cancelá alguna antes de hacer otra.');

    // Agrupa líneas repetidas del mismo producto.
    const merged = new Map();
    for (const it of body.items ?? []) {
      const id = int(it.product_id, 'producto');
      merged.set(id, (merged.get(id) ?? 0) + Number(it.qty));
    }
    const r = sales.quote([...merged].map(([product_id, qty]) => ({ product_id, qty })));

    // Retiro en el local (por defecto) o envío a domicilio. Para el envío, si no se indica
    // otra dirección, se usa la del perfil; si el perfil no tenía, queda guardada ahí.
    const delivery = body.delivery ?? 'retiro';
    if (!DELIVERY.includes(delivery)) throw bad('Forma de entrega inválida');
    const profileAddress = q('SELECT address FROM users WHERE id=?').get(userId)?.address ?? null;
    const address = delivery === 'envio' ? shippingAddress(parseAddress(body.address) ?? profileAddress) : null;

    return getOrder(tx(db, () => {
      for (const l of r.priced) {
        const { stock } = q('SELECT stock FROM products WHERE id=?').get(l.product.id);
        if (stock < l.qty) throw new HttpError(409, `No hay stock suficiente de "${l.product.name}"`);
      }
      const { lastInsertRowid } = q(`INSERT INTO orders (user_id, expires_at, subtotal, discount, total, note, delivery, address)
                                     VALUES (?,?,?,?,?,?,?,?)`)
        .run(userId, expiryFromNow(), r.subtotal, r.discount, r.total, str(body.note, 'nota', { required: false, max: 500 }),
          delivery, address);
      if (address && !profileAddress) q('UPDATE users SET address=? WHERE id=?').run(address, userId);
      const id = Number(lastInsertRowid);
      for (const l of r.priced) {
        q(`INSERT INTO order_items (order_id, product_id, name, qty, unit, unit_price, discount, promo_name)
           VALUES (?,?,?,?,?,?,?,?)`).run(id, l.product.id, l.product.name, l.qty, l.product.unit, l.unit_price, l.discount, l.promo_name);
        sales.moveStock(l.product.id, -l.qty, l.product.unit, { kind: 'reserva', order_id: id });
      }
      return id;
    }));
  }

  function cancel(id, { userId } = {}) {
    const o = getOrder(id);
    if (userId && o.user_id !== userId) throw notFound();
    if (!ACTIVE.includes(o.status)) throw bad(`La reserva ya está ${o.status}`);
    tx(db, () => {
      q(`UPDATE orders SET status='cancelada' WHERE id=?`).run(id);
      restock(o, 'reserva_cancelada');
    });
    return getOrder(id);
  }

  // El cliente corrige la dirección de una reserva con envío que todavía no se entregó.
  // No toca el perfil: cada reserva tiene su propia dirección.
  function setAddress(id, { userId, address }) {
    const o = getOrder(id);
    if (o.user_id !== userId) throw notFound();
    if (!ACTIVE.includes(o.status)) throw bad(`La reserva ya está ${o.status}`);
    if (o.delivery !== 'envio') throw bad('La reserva es para retirar en el local');
    q('UPDATE orders SET address=? WHERE id=?').run(shippingAddress(parseAddress(address)), id);
    return getOrder(id);
  }

  // Quién lleva una reserva con envío: un cadete propio (su id), una cadetería externa ('externa',
  // se coordina fuera de la app) o nadie todavía (null).
  function setCourier(id, value) {
    const o = getOrder(id);
    if (!ACTIVE.includes(o.status)) throw bad(`La reserva ya está ${o.status}`);
    if (o.delivery !== 'envio') throw bad('La reserva es para retirar en el local');
    let courierId = null, external = 0;
    if (value === 'externa') external = 1;
    else if (value !== null && value !== undefined && value !== '') {
      courierId = int(value, 'cadete');
      if (!q('SELECT 1 FROM couriers WHERE id=? AND active=1').get(courierId)) throw bad('Cadete inexistente');
    }
    q('UPDATE orders SET courier_id=?, courier_external=? WHERE id=?').run(courierId, external, id);
    return getOrder(id);
  }

  // Marcar como lista renueva el plazo para que el cliente tenga tiempo de retirarla.
  function markReady(id) {
    const o = getOrder(id);
    if (o.status !== 'pendiente') throw bad(`La reserva está ${o.status}`);
    q(`UPDATE orders SET status='lista', expires_at=? WHERE id=?`).run(expiryFromNow(), id);
    return getOrder(id);
  }

  // Anota el costo de envío (en centavos) para avisarle al cliente el total; se usa al entregar.
  function setShipping(id, shipping) {
    const o = getOrder(id);
    if (!ACTIVE.includes(o.status)) throw bad(`La reserva está ${o.status}`);
    q('UPDATE orders SET shipping=? WHERE id=?').run(sales.parseShipping(shipping), id);
    return getOrder(id);
  }

  // Entregar: se registra la venta con los precios congelados al reservar (el stock ya estaba descontado).
  // Si no se indica envío, se usa el anotado en la reserva.
  function deliver(id, { payment_method, shipping } = {}) {
    const o = getOrder(id);
    const shippingCents = sales.parseShipping(shipping ?? o.shipping);
    if (!ACTIVE.includes(o.status)) throw bad(`La reserva está ${o.status}`);
    tx(db, () => {
      const lines = o.items.map((it) => {
        const p = it.product_id && q('SELECT cost, unit FROM products WHERE id=?').get(it.product_id);
        return { ...it, unit_cost: p ? convertPrice(p.cost, p.unit, it.unit) : 0 };
      });
      const saleId = sales.recordSale({
        customer: o.customer_name,
        payment_method: str(payment_method, 'medio de pago', { required: false }),
        shipping: shippingCents,
        lines,
      }, { deductStock: false });
      q(`UPDATE orders SET status='entregada', sale_id=?, shipping=? WHERE id=?`).run(saleId, shippingCents, id);
    });
    return getOrder(id);
  }

  // Vence las reservas cuyo plazo pasó y devuelve su stock. Devuelve cuántas venció.
  function expire() {
    const due = q(`SELECT id FROM orders WHERE status IN ('pendiente','lista') AND expires_at < datetime('now','localtime')`).all();
    for (const { id } of due) {
      const o = getOrder(id);
      tx(db, () => {
        q(`UPDATE orders SET status='vencida' WHERE id=?`).run(id);
        restock(o, 'reserva_vencida');
      });
    }
    return due.length;
  }

  const filter = ({ status, userId }) => {
    const where = [], args = [];
    if (status) { where.push('o.status=?'); args.push(status); }
    if (userId) { where.push('o.user_id=?'); args.push(userId); }
    return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', args };
  };

  const list = ({ status, userId } = {}) => {
    expire();
    const f = filter({ status, userId });
    return q(`${orderSql} ${f.sql} ORDER BY o.id DESC LIMIT 200`).all(...f.args).map(withItems);
  };

  // Listado paginado para el panel: { orders, total, page, pages }.
  const PAGE_SIZE = 5;
  const page = ({ status, page: n } = {}) => {
    expire();
    const f = filter({ status });
    const total = q(`SELECT COUNT(*) AS n FROM orders o ${f.sql}`).get(...f.args).n;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const current = Math.min(pages, Math.max(1, Math.floor(Number(n)) || 1));
    const orders = q(`${orderSql} ${f.sql} ORDER BY o.id DESC LIMIT ? OFFSET ?`)
      .all(...f.args, PAGE_SIZE, (current - 1) * PAGE_SIZE).map(withItems);
    return { orders, total, page: current, pages };
  };

  const counts = () => {
    expire();
    return Object.fromEntries(q('SELECT status, COUNT(*) AS n FROM orders GROUP BY status').all().map((r) => [r.status, r.n]));
  };

  function setReservaDias(v) {
    const days = int(v, 'días de reserva', { min: 1 });
    if (days > 60) throw bad('Máximo 60 días');
    q(`UPDATE settings SET value=? WHERE key='reserva_dias'`).run(String(days));
    return { reserva_dias: days };
  }

  return { getOrder, create, cancel, setAddress, setCourier, markReady, setShipping, deliver, expire, list, page, counts, reservaDias, setReservaDias };
}
