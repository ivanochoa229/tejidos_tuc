// Unidades de venta y sus equivalencias. Lo usan el servidor y el frontend.
// `base` agrupa las unidades convertibles entre sí; `factor` es cuántas unidades base equivale.
export const UNITS = {
  u: { label: 'Unidad', base: 'u', factor: 1, start: 1, step: 1 },
  g: { label: 'Gramos (g)', base: 'g', factor: 1, start: 100, step: 50 },
  kg: { label: 'Kilos (kg)', base: 'g', factor: 1000, start: 1, step: 0.1 },
  cm: { label: 'Centímetros (cm)', base: 'cm', factor: 1, start: 50, step: 10 },
  m: { label: 'Metros (m)', base: 'cm', factor: 100, start: 1, step: 0.5 },
};

const round = (n) => Math.round(n * 1e6) / 1e6;

// Unidades en las que se puede expresar una cantidad de `unit` (incluida ella misma).
export const compatible = (unit) => Object.keys(UNITS).filter((k) => UNITS[k].base === UNITS[unit].base);

// Cantidad: 500 g -> 0,5 kg. Entre unidades no convertibles se deja igual.
export const convert = (qty, from, to) =>
  UNITS[from]?.base === UNITS[to]?.base ? round(qty * UNITS[from].factor / UNITS[to].factor) : qty;

// Importe por unidad (precio o costo): $10 por g -> $10.000 por kg.
export const convertPrice = (price, from, to) => convert(price, to, from);
