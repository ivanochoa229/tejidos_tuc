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
export function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 2600);
}

export async function safe(fn) {
  try { return await fn(); } catch (e) { toast(e.message, true); }
}

// Color estable a partir de un texto (para las fichas sin foto).
export function colorFor(text) {
  let h = 0;
  for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 45% 55%)`;
}
