// Utilidades compartidas del frontend.
export const $ = (s, r = document) => r.querySelector(s);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (c) => (c / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
export const qtyFmt = (n) => Number(Number(n).toFixed(3)).toLocaleString('es-AR');
// "3" para unidades, "250 g" o "1,5 kg" para el resto.
export const amount = (n, unit) => (unit === 'u' ? qtyFmt(n) : `${qtyFmt(n)} ${unit}`);

export async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Error');
    err.status = res.status;
    throw err;
  }
  return data;
}

let toastTimer;
// El aviso usa popover (si el navegador lo soporta) para quedar por encima de los diálogos abiertos.
export function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  clearTimeout(toastTimer);
  if (t.showPopover) {
    if (t.matches(':popover-open')) t.hidePopover();
    t.showPopover();
  }
  t.className = err ? 'err' : '';
  void t.offsetWidth; // fuerza el estilo inicial para que se vea la transición
  t.classList.add('show');
  toastTimer = setTimeout(() => {
    t.classList.remove('show');
    toastTimer = setTimeout(() => t.hidePopover?.(), 250);
  }, 2800);
}

export async function safe(fn) {
  try { return await fn(); } catch (e) { toast(e.message, true); }
}

// Tono estable a partir de un texto (para las fichas sin foto).
export function hueFor(text) {
  let h = 0;
  for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
