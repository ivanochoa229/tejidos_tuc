// Cálculo de promociones (lógica pura, sin base de datos).

export function isPromoActive(p, today) {
  if (!p.active) return false;
  if (p.starts_on && today < p.starts_on) return false;
  if (p.ends_on && today > p.ends_on) return false;
  return true;
}

// "3x2" y "$ menos por unidad" cuentan cantidades: en g o cm se aplicarían cada pocos gramos o centímetros.
export const allowsUnit = (kind, unit) => kind === 'percent' || (unit !== 'g' && unit !== 'cm');

function appliesTo(p, product) {
  if (!allowsUnit(p.kind, product.unit)) return false;
  if (p.scope === 'all') return true;
  if (p.scope === 'category') return product.category_id === p.target_id;
  return product.id === p.target_id;
}

// Descuento (centavos) de una promo sobre una línea; 0 si no aplica.
export function discountFor(p, unitPrice, qty) {
  if (p.kind === 'nxm') {
    if (p.buy_qty <= 0 || p.pay_qty >= p.buy_qty) return 0;
    const groups = Math.floor(qty / p.buy_qty);
    return groups * (p.buy_qty - p.pay_qty) * unitPrice;
  }
  if (qty < p.min_qty) return 0;
  if (p.kind === 'percent') return Math.round(unitPrice * qty * Math.min(p.value, 100) / 100);
  if (p.kind === 'fixed') return Math.round(Math.min(p.value, unitPrice) * qty);
  return 0;
}

// Aplica la mejor promoción (no se acumulan) a cada línea.
// lines: [{ product, qty }]  ->  [{ product, qty, unit_price, gross, discount, promo_name }]
export function priceLines(lines, promos, today = new Date().toISOString().slice(0, 10)) {
  const active = promos.filter((p) => isPromoActive(p, today));
  return lines.map(({ product, qty }) => {
    const gross = Math.round(product.price * qty);
    let best = { discount: 0, promo_name: null };
    for (const p of active) {
      if (!appliesTo(p, product)) continue;
      const d = Math.min(discountFor(p, product.price, qty), gross);
      if (d > best.discount) best = { discount: d, promo_name: p.name };
    }
    return { product, qty, unit_price: product.price, gross, ...best };
  });
}

// Texto corto para mostrar una promoción al cliente. `money` formatea centavos.
export function promoLabel(p, money = (c) => `$${(c / 100).toFixed(2)}`) {
  if (p.kind === 'nxm') return `Llevá ${p.buy_qty}, pagá ${p.pay_qty}`;
  const what = p.kind === 'percent' ? `${p.value}% OFF` : `${money(p.value)} menos c/u`;
  return p.min_qty > 1 ? `${what} llevando ${p.min_qty} o más` : what;
}

// Promociones vigentes que alcanzan a un producto (sin importar la cantidad).
export function promosFor(product, promos, today = new Date().toISOString().slice(0, 10)) {
  return promos.filter((p) => isPromoActive(p, today) && appliesTo(p, product));
}
