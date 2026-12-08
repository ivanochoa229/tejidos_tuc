// Utilidades compartidas del frontend.
export const $ = (s, r = document) => r.querySelector(s);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (c) => (c / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
export const qtyFmt = (n) => Number(Number(n).toFixed(3)).toLocaleString('es-AR');
// "3" para unidades, "250 g" o "1,5 kg" para el resto.
export const amount = (n, unit) => (unit === 'u' ? qtyFmt(n) : `${qtyFmt(n)} ${unit}`);

// Buscador: sin distinguir mayúsculas ni acentos ("algodon" encuentra "Algodón"), y con las
// palabras en cualquier orden ("rojo hilo" encuentra "Hilo rojo"). Devuelve un filtro de textos.
const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function matcher(query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return (text) => {
    const t = fold(text);
    return words.every((w) => t.includes(w));
  };
}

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

// Achica la foto en el celular antes de subirla: máximo 1200 px, WebP (o JPEG si el navegador no soporta WebP).
export async function shrinkImage(file, max = 1200) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const toBlob = (type) => new Promise((r) => canvas.toBlob(r, type, 0.82));
  const webp = await toBlob('image/webp');
  return webp?.type === 'image/webp' ? webp : toBlob('image/jpeg');
}

// Sube una foto directo a R2: el servidor da la URL firmada (ask) y después se confirma la clave (confirm).
export async function uploadImage(file, ask, confirm, max) {
  const blob = await shrinkImage(file, max);
  const { key, upload_url } = await ask({ content_type: blob.type, size: blob.size });
  const up = await fetch(upload_url, { method: 'PUT', headers: { 'content-type': blob.type }, body: blob });
  if (!up.ok) throw new Error('No se pudo subir la foto');
  return confirm(key);
}
