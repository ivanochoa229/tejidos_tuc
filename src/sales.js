import { tx } from './db.js';
import { bad, notFound, num, int, str } from './http.js';
import { priceLines } from './promos.js';
import { convert } from '../public/units.js';

// Lógica de ventas compartida por el panel (punto de venta) y, más adelante, las reservas.
export function createSales(db) {
  const q = (sql) => db.prepare(sql);
  const productSql = `SELECT p.*, c.name AS category FROM products p
                      LEFT JOIN categories c ON c.id = p.category_id`;

  const getProduct = (id) => {
    const p = q(`${productSql} WHERE p.id = ?`).get(id);
    if (!p) throw notFound();
    return p;
  };
  const allPromos = () => q('SELECT * FROM promotions ORDER BY active DESC, id DESC').all();

  // Suma (o resta) stock de una cantidad expresada en `unit`, convertida a la unidad actual del producto,
  // y lo anota en el historial. Debe llamarse dentro de tx().
  // info: { kind, unit_cost (centavos por unidad del producto), sale_id, order_id, note }
  function moveStock(productId, qty, unit, { kind, unit_cost = null, sale_id = null, order_id = null, note = null }) {
    const p = q('SELECT unit FROM products WHERE id=?').get(productId);
    if (!p) return;
    const delta = convert(qty, unit, p.unit);
    const { stock } = q('UPDATE products SET stock = ROUND(stock + ?, 6) WHERE id=? RETURNING stock').get(delta, productId);
    q(`INSERT INTO stock_movements (product_id, kind, qty, unit, unit_cost, stock_after, sale_id, order_id, note)
       VALUES (?,?,?,?,?,?,?,?,?)`).run(productId, kind, delta, p.unit, unit_cost, stock, sale_id, order_id, note);
  }

  // Calcula precios y promociones de una lista de { product_id, qty }.
  function quote(items) {
    if (!Array.isArray(items) || !items.length) throw bad('La venta no tiene productos');
    const lines = items.map((it) => {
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
      unit: l.product.unit, unit_price: l.unit_price, gross: l.gross, discount: l.discount, promo_name: l.promo_name,
    })),
  });

  // Costo de envío opcional, en centavos.
  const parseShipping = (v) => int(v, 'costo de envío', { def: 0 });

  function getSale(id) {
    const sale = q('SELECT * FROM sales WHERE id=?').get(id);
    if (!sale) throw notFound();
    return { ...sale, items: q('SELECT * FROM sale_items WHERE sale_id=?').all(id) };
  }

  // Guarda una venta con precios ya calculados. Debe llamarse dentro de tx().
  // lines: [{ product_id, name, qty, unit, unit_price, unit_cost, discount, promo_name }]
  // shipping: costo de envío en centavos, se suma al total.
  function recordSale({ customer, payment_method, shipping = 0, lines }, { deductStock = true } = {}) {
    const subtotal = lines.reduce((s, l) => s + Math.round(l.qty * l.unit_price), 0);
    const discount = lines.reduce((s, l) => s + l.discount, 0);
    const { lastInsertRowid } = q(`INSERT INTO sales (customer, payment_method, subtotal, discount, shipping, total)
                                   VALUES (?,?,?,?,?,?)`)
      .run(customer ?? null, payment_method || 'efectivo', subtotal, discount, shipping, subtotal - discount + shipping);
    const id = Number(lastInsertRowid);
    for (const l of lines) {
      q(`INSERT INTO sale_items (sale_id, product_id, name, qty, unit, unit_price, unit_cost, discount, promo_name)
         VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(id, l.product_id, l.name, l.qty, l.unit, l.unit_price, l.unit_cost, l.discount, l.promo_name ?? null);
      if (deductStock && l.product_id) moveStock(l.product_id, -l.qty, l.unit, { kind: 'venta', sale_id: id });
    }
    return id;
  }

  function createSale(b) {
    const payment_method = str(b.payment_method, 'medio de pago', { required: false });
    const customer = str(b.customer, 'cliente', { required: false });
    const shipping = parseShipping(b.shipping);
    const r = quote(b.items);
    const lines = r.priced.map((l) => ({
      product_id: l.product.id, name: l.product.name, qty: l.qty, unit: l.product.unit,
      unit_price: l.unit_price, unit_cost: l.product.cost, discount: l.discount, promo_name: l.promo_name,
    }));
    return getSale(tx(db, () => recordSale({ customer, payment_method, shipping, lines })));
  }

  function voidSale(id) {
    const sale = getSale(id);
    if (sale.voided) throw bad('La venta ya está anulada');
    tx(db, () => {
      q('UPDATE sales SET voided=1 WHERE id=?').run(id);
      for (const it of sale.items)
        if (it.product_id) moveStock(it.product_id, it.qty, it.unit, { kind: 'anulacion', sale_id: Number(id) });
    });
    return getSale(id);
  }

  return { productSql, getProduct, allPromos, quote, publicQuote, getSale, moveStock, recordSale, createSale, voidSale, parseShipping };
}
