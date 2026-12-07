import { notFound, num } from '../http.js';
import { priceLines, promosFor, promoLabel } from '../promos.js';

// Rutas públicas del catálogo (sin login). Nunca exponen costo ni stock exacto.
export function publicRoutes(db, sales, r2) {
  const q = (sql) => db.prepare(sql);
  const money = (c) => (c / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });

  function toPublic(p, promos) {
    const [line] = priceLines([{ product: p, qty: 1 }], promos);
    return {
      id: p.id, name: p.name, category_id: p.category_id, category: p.category, unit: p.unit,
      price: p.price, price_now: p.price - line.discount,
      available: p.stock > 0,
      image_url: r2 && p.image_key ? r2.publicUrl(p.image_key) : null,
      promos: promosFor(p, promos).map((x) => ({ name: x.name, label: promoLabel(x, money) })),
    };
  }

  return [
    ['GET', '/categories', () =>
      q(`SELECT c.id, c.name FROM categories c
         WHERE EXISTS (SELECT 1 FROM products p WHERE p.category_id=c.id AND p.active=1) ORDER BY c.name`).all()],
    ['GET', '/products', () => {
      const promos = sales.allPromos();
      return q(`${sales.productSql} WHERE p.active=1 ORDER BY p.name`).all().map((p) => toPublic(p, promos));
    }],
    ['GET', '/products/:id', ({ params }) => {
      const p = q(`${sales.productSql} WHERE p.id=? AND p.active=1`).get(params.id);
      if (!p) throw notFound();
      return toPublic(p, sales.allPromos());
    }],
    // Precio del carrito con promociones aplicadas.
    ['POST', '/quote', ({ body }) => {
      const items = (Array.isArray(body.items) ? body.items : []).filter((i) => num(i.qty, 'cantidad', { def: 0 }) > 0);
      return sales.publicQuote(sales.quote(items));
    }],
  ];
}
